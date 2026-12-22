import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:drift/drift.dart';
import 'package:uuid/uuid.dart';

import '../../../core/video/video_compressor.dart' show videoThumbPath;
import '../../../data/api/api_exception.dart';
import '../../../data/api/comms_api.dart';
import '../../../data/database/database.dart';
import '../../../data/realtime/frames.dart';
import '../../../domain/models/api/comms.dart';
import 'chat_repository.dart';
import 'media_uploader.dart';
import 'outbox_worker.dart';

/// Chat cached in Drift (`conversations`, `messages`, `outbox_messages`), written through REST and
/// the realtime socket (T-MOB-37).
///
/// * Realtime `msg`, `msg.receipt` and `msg.deleted` events are applied one at a time, each in
///   one transaction. A message is keyed by its server id; a server copy replaces the local
///   `sending` copy with the same client id, so a message delivered twice (socket and REST
///   reply, or socket and catch-up) is stored once.
/// * After each insert the conversation is trimmed to [chatCacheLimit] messages.
/// * `unread` grows for other people's new messages unless that conversation is open.
/// * Server system messages (`kind: system`) are stored by card: `expense`, `nudge`, `call`,
///   else `system`, with their `meta` in `metaJson`.
/// * [sendText] writes the `sending` row and its `outbox_messages` row in one transaction and
///   wakes the [OutboxWorker] (T-MOB-40), which also runs on app start, on a network change and
///   on every reconnect ([catchUp]).
class LocalChatRepository implements ChatRepository {
  LocalChatRepository(
    this._db,
    this._api, {
    required Stream<RealtimeEvent> events,
    required Future<String?> Function() myUserId,
    required String? familyId,
    DateTime Function()? clock,
    String Function()? newId,
    OutboxTimer? retryTimer,
    MediaUploader? uploader,
  })  : _uploader = uploader,
        _myUserId = myUserId,
        _familyId = familyId,
        _clock = clock ?? DateTime.now,
        _newId = newId ?? const Uuid().v4 {
    _sub = events.listen(
      (e) => _enqueue(() => _onEvent(e)),
      onError: (Object _) {},
    );
    _worker = OutboxWorker(
      _db,
      send: _sendRow,
      onSent: _onSent,
      onRejected: _onRejected,
      timer: retryTimer,
    );
  }

  final AppDatabase _db;
  final CommsApi _api;
  final MediaUploader? _uploader;
  final Future<String?> Function() _myUserId;
  final String? _familyId;
  final DateTime Function() _clock;
  final String Function() _newId;
  late final StreamSubscription<RealtimeEvent> _sub;
  late final OutboxWorker _worker;

  String? _me;
  String? _open;
  Future<void> _queue = Future.value();

  /// Read pointers the server has not accepted yet (offline), retried on [catchUp].
  final Map<String, String> _pendingReads = {};

  /// Completes when every realtime event received so far has been applied.
  Future<void> get settled => _queue;

  /// Completes when the outbox pass in progress (if any) is done.
  Future<void> get outboxIdle => _worker.idle;

  Future<String?> _meId() async {
    if (_me != null) return _me;
    try {
      _me = await _myUserId();
    } catch (_) {
      return null;
    }
    return _me;
  }

  Future<void> _enqueue(Future<void> Function() task) {
    final next = _queue.then((_) => task()).catchError((Object _) {});
    _queue = next;
    return next;
  }

  String _iso(DateTime t) {
    final u = t.toUtc();
    return DateTime.utc(
      u.year,
      u.month,
      u.day,
      u.hour,
      u.minute,
      u.second,
      u.millisecond,
    ).toIso8601String();
  }

  // ---------------------------------------------------------------- reading

  ConversationSummary _conv(ConversationRow r) => ConversationSummary(
        id: r.id,
        familyId: r.familyId,
        kind: r.kind,
        title: r.title,
        otherUserId: r.otherUserId,
        lastMessageId: r.lastMessageId,
        lastPreview: r.lastPreview,
        lastKind: r.lastKind,
        lastAt: r.lastAt,
        unread: r.unread,
        lastReadMessageId: r.lastReadMessageId,
      );

  ChatMessage _msg(MessageRow r) => ChatMessage(
        id: r.id,
        conversationId: r.conversationId,
        clientId: r.clientId,
        senderId: r.senderId,
        kind: r.kind,
        body: r.body,
        mediaId: r.mediaId,
        durationMs: r.durationMs,
        meta: (jsonDecode(r.metaJson) as Map).cast<String, dynamic>(),
        createdAt: r.createdAt,
        deletedAt: r.deletedAt,
        receipt: ChatReceipt.parse(r.receipt),
      );

  @override
  Stream<List<ConversationSummary>> watchConversations() {
    final q = _db.select(_db.conversations);
    final fam = _familyId;
    if (fam != null) q.where((t) => t.familyId.equals(fam));
    // SQLite sorts NULLs last in DESC: conversations without messages go to the end.
    q.orderBy([
      (t) => OrderingTerm.desc(t.lastAt),
      (t) => OrderingTerm.asc(t.id),
    ]);
    return q.watch().map((rows) => rows.map(_conv).toList());
  }

  @override
  Stream<List<ChatMessage>> watchMessages(String conversationId) {
    final q = _db.select(_db.messages)
      ..where((t) => t.conversationId.equals(conversationId))
      ..orderBy([
        (t) => OrderingTerm.desc(t.createdAt),
        (t) => OrderingTerm.desc(t.id),
      ])
      ..limit(chatCacheLimit);
    return q.watch().map((rows) => rows.map(_msg).toList());
  }

  @override
  Stream<int> watchTotalUnread() {
    final sum = _db.conversations.unread.sum();
    final q = _db.selectOnly(_db.conversations)..addColumns([sum]);
    final fam = _familyId;
    if (fam != null) q.where(_db.conversations.familyId.equals(fam));
    return q.watchSingle().map((r) => r.read(sum) ?? 0);
  }

  @override
  void setOpenConversation(String? conversationId) => _open = conversationId;

  // ------------------------------------------------------- applying messages

  /// Local kind of a server message: system cards by `meta.card`.
  static String localKind(String kind, Map<String, dynamic> meta) {
    if (kind != 'system') return kind;
    return switch (meta['card']) {
      'expense' => 'expense',
      'nudge' || 'nudge_reply' => 'nudge',
      'call' => 'call',
      _ => 'system',
    };
  }

  static String _preview(String kind, String? body, bool deleted) {
    if (deleted) return chatDeletedPreview;
    if (kind == 'voice' || kind == 'video') return '';
    final b = (body ?? '').trim();
    return b.length > 80 ? b.substring(0, 80) : b;
  }

  static int _rank(ChatReceipt r) => switch (r) {
        ChatReceipt.sending || ChatReceipt.failed => 0,
        ChatReceipt.sent => 1,
        ChatReceipt.delivered => 2,
        ChatReceipt.read => 3,
      };

  /// Stores [m]; returns true when it was not known before (neither by id nor as my pending
  /// copy). Must run inside a transaction.
  Future<bool> _store(Message m, String? me, {String? clientId}) async {
    final cid = m.clientId ?? clientId;
    final existing = await (_db.select(_db.messages)
          ..where((t) => t.id.equals(m.id)))
        .getSingleOrNull();
    var hadPending = false;
    if (cid != null) {
      hadPending = await (_db.delete(_db.messages)
                ..where(
                  (t) => t.clientId.equals(cid) & t.id.equals(m.id).not(),
                ))
              .go() >
          0;
    }
    var receipt = ChatReceipt.sent;
    if (me != null &&
        m.senderId == me &&
        m.receipts.any((r) => r.readAt != null)) {
      receipt = ChatReceipt.read;
    }
    if (existing != null) {
      final old = ChatReceipt.parse(existing.receipt);
      if (_rank(old) > _rank(receipt)) receipt = old;
    }
    final kind = localKind(m.kind, m.meta);
    final deleted = m.deletedAt ?? existing?.deletedAt;
    await _db.into(_db.messages).insertOnConflictUpdate(
          MessagesCompanion.insert(
            id: m.id,
            conversationId: m.conversationId,
            clientId: Value(cid),
            senderId: m.senderId ?? '',
            kind: kind,
            body: Value(deleted != null ? null : m.body),
            mediaId: Value(m.mediaId),
            durationMs: Value(m.durationMs),
            metaJson: Value(jsonEncode(m.meta)),
            createdAt: m.createdAt,
            deletedAt: Value(deleted),
            receipt: Value(receipt.name),
          ),
        );
    return existing == null && !hadPending;
  }

  /// Moves the conversation's "last" fields to [m] when it is the newest. Returns false when the
  /// conversation is not known here yet.
  Future<bool> _touchConversation(
    Message m, {
    required bool countUnread,
  }) async {
    final c = await (_db.select(_db.conversations)
          ..where((t) => t.id.equals(m.conversationId)))
        .getSingleOrNull();
    if (c == null) return false;
    final newest = c.lastAt == null || m.createdAt.compareTo(c.lastAt!) >= 0;
    final kind = localKind(m.kind, m.meta);
    await (_db.update(_db.conversations)..where((t) => t.id.equals(c.id)))
        .write(
      ConversationsCompanion(
        lastMessageId: newest ? Value(m.id) : const Value.absent(),
        lastPreview: newest
            ? Value(_preview(kind, m.body, m.deletedAt != null))
            : const Value.absent(),
        lastKind: newest ? Value(kind) : const Value.absent(),
        lastAt: newest ? Value(m.createdAt) : const Value.absent(),
        unread: countUnread ? Value(c.unread + 1) : const Value.absent(),
      ),
    );
    return true;
  }

  Future<void> _trim(String conversationId) => _db.customUpdate(
        'DELETE FROM messages WHERE conversation_id = ?1 AND receipt != ?2 '
        'AND id NOT IN (SELECT id FROM messages WHERE conversation_id = ?1 '
        'ORDER BY created_at DESC, id DESC LIMIT ?3)',
        variables: [
          Variable.withString(conversationId),
          Variable.withString(ChatReceipt.sending.name),
          Variable.withInt(chatCacheLimit),
        ],
        updates: {_db.messages},
        updateKind: UpdateKind.delete,
      );

  /// Applies one message from the socket, a REST reply or catch-up. [live] messages may count as
  /// unread; fetched ones do not (the server's count is used instead).
  Future<void> _apply(Message m, {required bool live, String? clientId}) async {
    final me = await _meId();
    var unknownConversation = false;
    await _db.transaction(() async {
      final fresh = await _store(m, me, clientId: clientId);
      final countUnread = live &&
          fresh &&
          m.deletedAt == null &&
          (m.senderId == null || m.senderId != me) &&
          m.conversationId != _open;
      unknownConversation =
          !await _touchConversation(m, countUnread: countUnread);
      await _trim(m.conversationId);
    });
    if (unknownConversation && live) {
      // A conversation opened elsewhere (a new direct chat): fetch the list.
      unawaited(
        _refreshConversations().catchError((Object _) => <Conversation>[]),
      );
    }
  }

  Future<void> _onEvent(RealtimeEvent e) async {
    switch (e) {
      case MessageEvent():
        await _apply(Message.fromJson(e.message), live: true);
      case ReceiptEvent():
        await _onReceipt(e);
      case MessageDeletedEvent():
        await _markDeleted(e.messageId, e.ts);
      default:
        break;
    }
  }

  Future<void> _onReceipt(ReceiptEvent e) async {
    final me = await _meId();
    await _db.transaction(() async {
      if (me != null && e.userId == me) {
        // Read on another of my devices.
        await (_db.update(_db.conversations)
              ..where((t) => t.id.equals(e.conversationId)))
            .write(
          ConversationsCompanion(
            unread: const Value(0),
            lastReadMessageId: Value(e.upTo),
          ),
        );
        return;
      }
      if (me == null) return;
      final upTo = await (_db.select(_db.messages)
            ..where((t) => t.id.equals(e.upTo)))
          .getSingleOrNull();
      final q = _db.update(_db.messages)
        ..where(
          (t) =>
              t.conversationId.equals(e.conversationId) &
              t.senderId.equals(me) &
              t.receipt
                  .isIn([ChatReceipt.sent.name, ChatReceipt.delivered.name]) &
              (upTo != null
                  ? t.createdAt.isSmallerOrEqualValue(upTo.createdAt)
                  // UUID v7 ids sort by time.
                  : t.id.isSmallerOrEqualValue(e.upTo)),
        );
      await q.write(MessagesCompanion(receipt: Value(ChatReceipt.read.name)));
    });
  }

  Future<void> _markDeleted(String messageId, String? at) async {
    await _db.transaction(() async {
      final row = await (_db.select(_db.messages)
            ..where((t) => t.id.equals(messageId)))
          .getSingleOrNull();
      if (row == null) return;
      await (_db.update(_db.messages)..where((t) => t.id.equals(messageId)))
          .write(
        MessagesCompanion(
          body: const Value(null),
          deletedAt: Value(row.deletedAt ?? at ?? _iso(_clock())),
        ),
      );
      await (_db.update(_db.conversations)
            ..where(
              (t) =>
                  t.id.equals(row.conversationId) &
                  t.lastMessageId.equals(messageId),
            ))
          .write(
        const ConversationsCompanion(
          lastPreview: Value(chatDeletedPreview),
        ),
      );
    });
  }

  // --------------------------------------------------------------- catch-up

  Future<void> _upsertConversation(Conversation c, String? me) async {
    final existing = await (_db.select(_db.conversations)
          ..where((t) => t.id.equals(c.id)))
        .getSingleOrNull();
    String? other;
    if (c.kind == 'direct') {
      for (final m in c.members) {
        if (m.userId != me) other = m.userId;
      }
      other ??= existing?.otherUserId;
    }
    var title = c.title ?? '';
    if (title.isEmpty && other != null) {
      title = c.members
              .where((m) => m.userId == other)
              .map((m) => m.displayName)
              .firstOrNull ??
          '';
    }
    if (title.isEmpty) title = existing?.title ?? '';
    final last = c.last;
    final lastKind = last == null ? null : localKind(last.kind, const {});
    await _db.into(_db.conversations).insertOnConflictUpdate(
          ConversationsCompanion.insert(
            id: c.id,
            familyId: c.familyId ?? existing?.familyId ?? _familyId ?? '',
            kind: c.kind,
            title: title,
            otherUserId: Value(other),
            lastMessageId: Value(last?.id ?? existing?.lastMessageId),
            lastPreview: Value(
              last != null
                  ? (last.preview ?? '')
                  : (existing?.lastPreview ?? ''),
            ),
            lastKind: Value(lastKind ?? existing?.lastKind ?? 'text'),
            lastAt: Value(last?.createdAt ?? existing?.lastAt),
            unread: Value(c.id == _open ? 0 : c.unread),
            lastReadMessageId: Value(existing?.lastReadMessageId),
          ),
        );
  }

  Future<List<Conversation>> _refreshConversations() async {
    final fam = _familyId;
    if (fam == null) return const [];
    final list = await _api.conversationList(fam);
    final me = await _meId();
    await _db.transaction(() async {
      for (final c in list.items) {
        await _upsertConversation(c, me);
      }
    });
    return list.items;
  }

  /// Newest message the server already gave us (not a local `sending` copy).
  Future<MessageRow?> _edge(String conversationId, {required bool newest}) {
    final q = _db.select(_db.messages)
      ..where(
        (t) =>
            t.conversationId.equals(conversationId) &
            t.receipt.equals(ChatReceipt.sending.name).not() &
            t.receipt.equals(ChatReceipt.failed.name).not(),
      )
      ..orderBy([
        (t) => newest
            ? OrderingTerm.desc(t.createdAt)
            : OrderingTerm.asc(t.createdAt),
        (t) => newest ? OrderingTerm.desc(t.id) : OrderingTerm.asc(t.id),
      ])
      ..limit(1);
    return q.getSingleOrNull();
  }

  /// Fetches pages newest first until one reaches a message we already hold.
  Future<void> _fetchNewer(Conversation c) async {
    final known = await _edge(c.id, newest: true);
    if (known != null && c.last?.id == known.id) return;
    String? cursor;
    for (var page = 0; page < chatCacheLimit ~/ 50; page++) {
      final p = await _api.messages(c.id, cursor: cursor);
      final reached = known != null && p.items.any((m) => m.id == known.id);
      for (final m in p.items.reversed) {
        await _apply(m, live: false);
      }
      if (reached || p.nextCursor == null || p.items.isEmpty) return;
      cursor = p.nextCursor;
    }
  }

  @override
  Future<void> catchUp() async {
    for (final e in Map.of(_pendingReads).entries) {
      try {
        await _api.markRead(e.key, e.value);
        _pendingReads.remove(e.key);
      } catch (_) {}
    }
    // Queued messages go first, in order (FR-CHAT-06).
    await flushOutbox();
    final items = await _refreshConversations();
    for (final c in items) {
      await _fetchNewer(c);
    }
  }

  @override
  Future<void> loadOlder(String conversationId) async {
    final oldest = await _edge(conversationId, newest: false);
    final p = await _api.messages(conversationId, cursor: oldest?.id);
    final me = await _meId();
    await _db.transaction(() async {
      for (final m in p.items) {
        await _store(m, me);
      }
    });
  }

  // ---------------------------------------------------------------- writing

  @override
  Future<String> sendText(String conversationId, String body) async {
    final text = body.trim();
    if (text.isEmpty || text.length > chatMaxTextLength) {
      throw ArgumentError.value(
        body.length,
        'body',
        '1 to $chatMaxTextLength characters',
      );
    }
    final me = await _meId() ?? '';
    final clientId = _newId();
    final now = _iso(_clock());
    await _db.transaction(() async {
      await _db.into(_db.outboxMessages).insert(
            OutboxMessagesCompanion.insert(
              clientId: clientId,
              conversationId: conversationId,
              kind: 'text',
              body: Value(text),
              createdAt: now,
            ),
          );
      await _db.into(_db.messages).insert(
            MessagesCompanion.insert(
              id: clientId,
              conversationId: conversationId,
              clientId: Value(clientId),
              senderId: me,
              kind: 'text',
              body: Value(text),
              createdAt: now,
              receipt: Value(ChatReceipt.sending.name),
            ),
          );
      await (_db.update(_db.conversations)
            ..where((t) => t.id.equals(conversationId)))
          .write(
        ConversationsCompanion(
          lastMessageId: Value(clientId),
          lastPreview: Value(_preview('text', text, false)),
          lastKind: const Value('text'),
          lastAt: Value(now),
        ),
      );
    });
    unawaited(flushOutbox());
    return clientId;
  }

  /// Text goes straight to `POST …/messages`; a voice note or video is uploaded first (presign, `PUT`,
  /// confirm: the confirm call creates the message). A recording that is gone (the system
  /// cleared its cache) is refused for good.
  Future<Message> _sendRow(OutboxMessageRow r) async {
    if (r.kind != 'voice' && r.kind != 'video') {
      return _api.sendMessage(
        r.conversationId,
        {'id': r.clientId, 'body': r.body},
      );
    }
    final path = r.localMediaPath;
    final uploader = _uploader;
    if (path == null || !File(path).existsSync() || uploader == null) {
      throw ApiException(400, 'recording missing', code: 'media_missing');
    }
    final video = r.kind == 'video';
    final ref = await uploader.upload(
      video ? MediaKind.video : MediaKind.voice,
      File(path),
      r.durationMs ?? 0,
      conversationId: r.conversationId,
      clientId: r.clientId,
      thumb: video ? File(videoThumbPath(path)) : null,
    );
    return ref.message;
  }

  @override
  Future<String> sendVoice(
    String conversationId,
    File file,
    int durationMs,
  ) async {
    final me = await _meId() ?? '';
    final clientId = _newId();
    final now = _iso(_clock());
    await _db.transaction(() async {
      await _db.into(_db.outboxMessages).insert(
            OutboxMessagesCompanion.insert(
              clientId: clientId,
              conversationId: conversationId,
              kind: 'voice',
              localMediaPath: Value(file.path),
              durationMs: Value(durationMs),
              createdAt: now,
            ),
          );
      await _db.into(_db.messages).insert(
            MessagesCompanion.insert(
              id: clientId,
              conversationId: conversationId,
              clientId: Value(clientId),
              senderId: me,
              kind: 'voice',
              durationMs: Value(durationMs),
              createdAt: now,
              receipt: Value(ChatReceipt.sending.name),
            ),
          );
      await (_db.update(_db.conversations)
            ..where((t) => t.id.equals(conversationId)))
          .write(
        ConversationsCompanion(
          lastMessageId: Value(clientId),
          lastPreview: const Value(''),
          lastKind: const Value('voice'),
          lastAt: Value(now),
        ),
      );
    });
    unawaited(flushOutbox());
    return clientId;
  }

  @override
  Future<String> sendVideo(
    String conversationId,
    File file,
    File thumb,
    int durationMs,
  ) async {
    final me = await _meId() ?? '';
    final clientId = _newId();
    final now = _iso(_clock());
    await _db.transaction(() async {
      await _db.into(_db.outboxMessages).insert(
            OutboxMessagesCompanion.insert(
              clientId: clientId,
              conversationId: conversationId,
              kind: 'video',
              localMediaPath: Value(file.path),
              durationMs: Value(durationMs),
              createdAt: now,
            ),
          );
      await _db.into(_db.messages).insert(
            MessagesCompanion.insert(
              id: clientId,
              conversationId: conversationId,
              clientId: Value(clientId),
              senderId: me,
              kind: 'video',
              durationMs: Value(durationMs),
              createdAt: now,
              receipt: Value(ChatReceipt.sending.name),
            ),
          );
      await (_db.update(_db.conversations)
            ..where((t) => t.id.equals(conversationId)))
          .write(
        ConversationsCompanion(
          lastMessageId: Value(clientId),
          lastPreview: const Value(''),
          lastKind: const Value('video'),
          lastAt: Value(now),
        ),
      );
    });
    unawaited(flushOutbox());
    return clientId;
  }

  @override
  Future<void> flushOutbox() => _worker.wake();

  void _deleteRecording(OutboxMessageRow r) {
    final path = r.localMediaPath;
    if (path == null) return;
    for (final p in [path, if (r.kind == 'video') videoThumbPath(path)]) {
      try {
        final f = File(p);
        if (f.existsSync()) f.deleteSync();
      } catch (_) {}
    }
  }

  /// The server took [r] ([server] is its copy; null after a `409`, when it already had the
  /// client id: the socket or catch-up brings the copy).
  Future<void> _onSent(OutboxMessageRow r, Message? server) async {
    await _commitSent(r, server);
    _deleteRecording(r); // after the confirm the file is no longer needed
  }

  Future<void> _commitSent(OutboxMessageRow r, Message? server) =>
      _db.transaction(() async {
        await (_db.delete(_db.outboxMessages)
              ..where((t) => t.clientId.equals(r.clientId)))
            .go();
        if (server != null) {
          await _apply(server, live: false, clientId: r.clientId);
          return;
        }
        await (_db.update(_db.messages)
              ..where(
                (t) =>
                    t.id.equals(r.clientId) &
                    t.receipt.equals(ChatReceipt.sending.name),
              ))
            .write(MessagesCompanion(receipt: Value(ChatReceipt.sent.name)));
      });

  /// The server refused [r] for good: it leaves the queue and its bubble shows "আবার পাঠান".
  Future<void> _onRejected(OutboxMessageRow r) async {
    await _commitRejected(r);
    _deleteRecording(r);
  }

  Future<void> _commitRejected(OutboxMessageRow r) => _db.transaction(() async {
        await (_db.delete(_db.outboxMessages)
              ..where((t) => t.clientId.equals(r.clientId)))
            .go();
        await (_db.update(_db.messages)..where((t) => t.id.equals(r.clientId)))
            .write(
          MessagesCompanion(receipt: Value(ChatReceipt.failed.name)),
        );
      });

  @override
  Future<void> retry(String clientId) async {
    final row = await (_db.select(_db.messages)
          ..where(
            (t) =>
                t.id.equals(clientId) &
                t.receipt.equals(ChatReceipt.failed.name),
          ))
        .getSingleOrNull();
    if (row == null) return;
    await _db.transaction(() async {
      await _db.into(_db.outboxMessages).insertOnConflictUpdate(
            OutboxMessagesCompanion.insert(
              clientId: clientId,
              conversationId: row.conversationId,
              kind: row.kind,
              body: Value(row.body),
              durationMs: Value(row.durationMs),
              createdAt: row.createdAt,
            ),
          );
      await (_db.update(_db.messages)..where((t) => t.id.equals(clientId)))
          .write(MessagesCompanion(receipt: Value(ChatReceipt.sending.name)));
    });
    unawaited(flushOutbox());
  }

  @override
  Future<void> markRead(String conversationId, String upToMessageId) async {
    await (_db.update(_db.conversations)
          ..where((t) => t.id.equals(conversationId)))
        .write(
      ConversationsCompanion(
        unread: const Value(0),
        lastReadMessageId: Value(upToMessageId),
      ),
    );
    try {
      await _api.markRead(conversationId, upToMessageId);
      _pendingReads.remove(conversationId);
    } catch (_) {
      _pendingReads[conversationId] = upToMessageId;
    }
  }

  @override
  Future<void> deleteMine(String messageId) async {
    final row = await (_db.select(_db.messages)
          ..where((t) => t.id.equals(messageId)))
        .getSingleOrNull();
    if (row == null) throw const ChatDeleteNotAllowed('not_found');
    final me = await _meId();
    if (me == null || row.senderId != me) {
      throw const ChatDeleteNotAllowed('not_mine');
    }
    final age = _clock().toUtc().difference(DateTime.parse(row.createdAt));
    if (age > chatDeleteWindow) {
      throw const ChatDeleteNotAllowed('window_closed');
    }
    final queued = await (_db.delete(_db.outboxMessages)
              ..where((t) => t.clientId.equals(messageId)))
            .go() >
        0;
    if (!queued) await _api.deleteMessage(messageId);
    await _markDeleted(messageId, null);
  }

  @override
  Future<String> openDirect(String userId) async {
    final local = await (_db.select(_db.conversations)
          ..where(
            (t) => t.kind.equals('direct') & t.otherUserId.equals(userId),
          )
          ..limit(1))
        .getSingleOrNull();
    if (local != null) return local.id;
    final fam = _familyId;
    if (fam == null) throw StateError('no active family');
    final c = await _api.openDirect(fam, userId);
    final me = await _meId();
    await _upsertConversation(c, me);
    if (c.kind == 'direct') {
      await (_db.update(_db.conversations)..where((t) => t.id.equals(c.id)))
          .write(ConversationsCompanion(otherUserId: Value(userId)));
    }
    return c.id;
  }

  @override
  void dispose() {
    _worker.dispose();
    unawaited(_sub.cancel());
  }
}
