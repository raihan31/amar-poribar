import 'dart:async';
import 'dart:io';

import 'chat_repository.dart';

/// In-memory chat for screen tests and previews, seeded from the design boards (`Chat.dc.html`,
/// `ChatList.dc.html`). "Me" is আব্বু (`u-abbu`), as in `FakeFamilyRepository`.
class FakeChatRepository implements ChatRepository {
  FakeChatRepository({
    List<ConversationSummary>? conversations,
    List<ChatMessage>? messages,
    this.myUserId = 'u-abbu',
    DateTime Function()? clock,
  })  : _conversations = [...(conversations ?? seedConversations)],
        _messages = [...(messages ?? seedMessages)],
        _clock = clock ?? DateTime.now;

  final String myUserId;
  final DateTime Function() _clock;
  final List<ConversationSummary> _conversations;
  final List<ChatMessage> _messages;
  final _changes = StreamController<void>.broadcast();
  String? openConversation;
  int _seq = 0;

  /// Calls made, for assertions: `sendText c1`, `markRead c1 m3`, `delete m1`, `catchUp`, ….
  final List<String> calls = [];

  static const groupId = 'c-all';

  static const seedConversations = [
    ConversationSummary(
      id: groupId,
      familyId: 'f-rahim',
      kind: 'group',
      title: 'সবাই',
      lastMessageId: 'm6',
      lastPreview: 'ইলিশ নেবেন?',
      lastAt: '2026-11-09T12:05:00.000Z',
      unread: 2,
    ),
    ConversationSummary(
      id: 'c-ammu',
      familyId: 'f-rahim',
      kind: 'direct',
      title: 'আম্মু',
      otherUserId: 'u-ammu',
      lastKind: 'voice',
      lastAt: '2026-11-09T11:55:00.000Z',
    ),
    ConversationSummary(
      id: 'c-dadi',
      familyId: 'f-rahim',
      kind: 'direct',
      title: 'দাদি',
      otherUserId: 'u-dadi',
      lastKind: 'nudge',
      lastPreview: 'খেতে আসুন',
      lastAt: '2026-11-08T13:00:00.000Z',
    ),
    ConversationSummary(
      id: 'c-tanvir',
      familyId: 'f-rahim',
      kind: 'direct',
      title: 'তানভীর',
      otherUserId: 'u-tanvir',
      lastKind: 'video',
      lastAt: '2026-11-08T10:00:00.000Z',
    ),
  ];

  static const seedMessages = [
    ChatMessage(
      id: 'm1',
      conversationId: groupId,
      senderId: '',
      kind: 'nudge',
      meta: {
        'card': 'nudge',
        'from': 'u-abbu',
        'to': 'u-ammu',
        'phrase': 'খেতে আসুন',
      },
      createdAt: '2026-11-09T11:40:00.000Z',
    ),
    ChatMessage(
      id: 'm2',
      conversationId: groupId,
      senderId: '',
      kind: 'expense',
      meta: {
        'card': 'expense',
        'by': 'u-ammu',
        'category': 'বাজার',
        'amountPaisa': 85000,
      },
      createdAt: '2026-11-09T11:45:00.000Z',
    ),
    ChatMessage(
      id: 'm3',
      conversationId: groupId,
      senderId: 'u-dadi',
      kind: 'voice',
      mediaId: 'media-dadi',
      durationMs: 18000,
      createdAt: '2026-11-09T11:50:00.000Z',
    ),
    ChatMessage(
      id: 'm4',
      conversationId: groupId,
      senderId: 'u-tanvir',
      kind: 'video',
      mediaId: 'media-tanvir',
      durationMs: 24000,
      createdAt: '2026-11-09T11:55:00.000Z',
    ),
    ChatMessage(
      id: 'm5',
      conversationId: groupId,
      senderId: 'u-ammu',
      kind: 'text',
      body: 'আজ বাজারে ইলিশ উঠেছে, নেব?',
      createdAt: '2026-11-09T12:02:00.000Z',
    ),
    ChatMessage(
      id: 'm6',
      conversationId: groupId,
      senderId: 'u-abbu',
      kind: 'text',
      body: 'হ্যাঁ, দুই কেজি নিন',
      createdAt: '2026-11-09T12:05:00.000Z',
      receipt: ChatReceipt.delivered,
    ),
  ];

  List<ConversationSummary> get conversations =>
      List.unmodifiable(_conversations);
  List<ChatMessage> get messages => List.unmodifiable(_messages);

  void _changed() => _changes.add(null);

  /// Current value first, then one per change. Subscribes to changes as soon as it is listened
  /// to, so a change made right after the first value is never missed.
  Stream<T> _watch<T>(T Function() read) {
    late final StreamController<T> out;
    StreamSubscription<void>? sub;
    out = StreamController<T>(
      onListen: () {
        out.add(read());
        sub = _changes.stream.listen((_) => out.add(read()));
      },
      onCancel: () => sub?.cancel(),
    );
    return out.stream;
  }

  List<ConversationSummary> _sortedConversations() => [..._conversations]
    ..sort((a, b) => (b.lastAt ?? '').compareTo(a.lastAt ?? ''));

  /// Adds a message as if it arrived from the server.
  void receive(ChatMessage m) {
    _messages.removeWhere((x) => x.id == m.id);
    _messages.add(m);
    final i = _conversations.indexWhere((c) => c.id == m.conversationId);
    if (i >= 0) {
      final c = _conversations[i];
      _conversations[i] = _copy(
        c,
        lastMessageId: m.id,
        lastPreview: m.kind == 'text' ? (m.body ?? '') : '',
        lastKind: m.kind,
        lastAt: m.createdAt,
        unread: m.isMine(myUserId) || m.conversationId == openConversation
            ? c.unread
            : c.unread + 1,
      );
    }
    _changed();
  }

  static ConversationSummary _copy(
    ConversationSummary c, {
    String? lastMessageId,
    String? lastPreview,
    String? lastKind,
    String? lastAt,
    int? unread,
    String? lastReadMessageId,
  }) =>
      ConversationSummary(
        id: c.id,
        familyId: c.familyId,
        kind: c.kind,
        title: c.title,
        otherUserId: c.otherUserId,
        lastMessageId: lastMessageId ?? c.lastMessageId,
        lastPreview: lastPreview ?? c.lastPreview,
        lastKind: lastKind ?? c.lastKind,
        lastAt: lastAt ?? c.lastAt,
        unread: unread ?? c.unread,
        lastReadMessageId: lastReadMessageId ?? c.lastReadMessageId,
      );

  @override
  Stream<List<ConversationSummary>> watchConversations() =>
      _watch(_sortedConversations);

  @override
  Stream<List<ChatMessage>> watchMessages(String conversationId) => _watch(
        () =>
            _messages.where((m) => m.conversationId == conversationId).toList()
              ..sort((a, b) {
                final t = b.createdAt.compareTo(a.createdAt);
                return t != 0 ? t : b.id.compareTo(a.id);
              }),
      );

  @override
  Stream<int> watchTotalUnread() =>
      _watch(() => _conversations.fold(0, (s, c) => s + c.unread));

  @override
  Future<void> loadOlder(String conversationId) async {
    calls.add('loadOlder $conversationId');
  }

  @override
  Future<String> sendText(String conversationId, String body) async {
    calls.add('sendText $conversationId');
    final id = 'local-${++_seq}';
    receive(
      ChatMessage(
        id: id,
        conversationId: conversationId,
        clientId: id,
        senderId: myUserId,
        kind: 'text',
        body: body.trim(),
        createdAt: _clock().toUtc().toIso8601String(),
        receipt: ChatReceipt.sending,
      ),
    );
    return id;
  }

  @override
  Future<String> sendVoice(
    String conversationId,
    File file,
    int durationMs,
  ) async {
    calls.add('sendVoice $conversationId');
    final id = 'local-${++_seq}';
    receive(
      ChatMessage(
        id: id,
        conversationId: conversationId,
        clientId: id,
        senderId: myUserId,
        kind: 'voice',
        durationMs: durationMs,
        createdAt: _clock().toUtc().toIso8601String(),
        receipt: ChatReceipt.sending,
      ),
    );
    return id;
  }

  @override
  Future<String> sendVideo(
    String conversationId,
    File file,
    File thumb,
    int durationMs,
  ) async {
    calls.add('sendVideo $conversationId');
    final id = 'local-${++_seq}';
    receive(
      ChatMessage(
        id: id,
        conversationId: conversationId,
        clientId: id,
        senderId: myUserId,
        kind: 'video',
        durationMs: durationMs,
        createdAt: _clock().toUtc().toIso8601String(),
        receipt: ChatReceipt.sending,
      ),
    );
    return id;
  }

  @override
  Future<void> markRead(String conversationId, String upToMessageId) async {
    calls.add('markRead $conversationId $upToMessageId');
    final i = _conversations.indexWhere((c) => c.id == conversationId);
    if (i >= 0) {
      _conversations[i] = _copy(
        _conversations[i],
        unread: 0,
        lastReadMessageId: upToMessageId,
      );
    }
    _changed();
  }

  @override
  Future<void> deleteMine(String messageId) async {
    calls.add('delete $messageId');
    final i = _messages.indexWhere((m) => m.id == messageId);
    if (i < 0) throw const ChatDeleteNotAllowed('not_found');
    final m = _messages[i];
    if (!m.isMine(myUserId)) throw const ChatDeleteNotAllowed('not_mine');
    if (_clock().toUtc().difference(DateTime.parse(m.createdAt)) >
        chatDeleteWindow) {
      throw const ChatDeleteNotAllowed('window_closed');
    }
    _messages[i] = ChatMessage(
      id: m.id,
      conversationId: m.conversationId,
      clientId: m.clientId,
      senderId: m.senderId,
      kind: m.kind,
      meta: m.meta,
      createdAt: m.createdAt,
      deletedAt: _clock().toUtc().toIso8601String(),
      receipt: m.receipt,
    );
    _changed();
  }

  @override
  Future<String> openDirect(String userId) async {
    calls.add('openDirect $userId');
    return _conversations
        .firstWhere(
          (c) => c.kind == 'direct' && c.otherUserId == userId,
          orElse: () => throw StateError('no direct conversation with $userId'),
        )
        .id;
  }

  @override
  void setOpenConversation(String? conversationId) =>
      openConversation = conversationId;

  @override
  Future<void> flushOutbox() async => calls.add('flushOutbox');

  @override
  Future<void> retry(String clientId) async {
    calls.add('retry $clientId');
    final i = _messages.indexWhere((m) => m.id == clientId);
    if (i < 0 || _messages[i].receipt != ChatReceipt.failed) return;
    final m = _messages[i];
    _messages[i] = ChatMessage(
      id: m.id,
      conversationId: m.conversationId,
      clientId: m.clientId,
      senderId: m.senderId,
      kind: m.kind,
      body: m.body,
      meta: m.meta,
      createdAt: m.createdAt,
      receipt: ChatReceipt.sending,
    );
    _changed();
  }

  @override
  Future<void> catchUp() async => calls.add('catchUp');

  @override
  void dispose() {}
}
