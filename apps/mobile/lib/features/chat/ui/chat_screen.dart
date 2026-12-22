import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/audio/voice_player.dart';
import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money_format.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/theme/ui_scale.dart';
import '../../../data/realtime/frames.dart' show TypingEvent;
import '../../../domain/models/member.dart';
import '../../../l10n/gen/app_localizations.dart';
import '../../../presentation/providers/auth_provider.dart';
import '../../../ui/member_avatar.dart';
import '../../call/ui/call_picker_sheet.dart';
import '../../family/state/family_providers.dart';
import '../../presence/state/presence_provider.dart';
import '../../transactions/data/transaction_repository.dart' show dayHeader;
import '../state/chat_providers.dart';
import '../widgets/cached_video_player.dart';
import '../widgets/chat_media_attachment.dart';
import '../widgets/chat_palette.dart';
import '../widgets/day_chip.dart';
import '../widgets/event_card.dart';
import '../widgets/receipt_label.dart';
import '../widgets/text_bubble.dart';
import '../widgets/video_bubble.dart';
import '../widgets/voice_bubble.dart';
import 'chat_format.dart';
import 'composer.dart';

/// Where "now" comes from for the day chips and the 24 h delete window; tests override it.
final chatClockProvider = Provider<DateTime Function()>((_) => DateTime.now);

/// Screen 3: one conversation, read side (FR-CHAT-01, -03, -05, -08). Route
/// `/talk/:conversationId`. Board: Chat.dc.html. The composer, the typing line and "আবার পাঠান"
/// on failed messages are T-MOB-40.
///
/// While open it tells the repository the conversation is on screen, marks everything read on
/// open and on each new message, fetches older pages when scrolled to the top, and in Simple mode
/// reads new incoming text aloud.
class ChatScreen extends ConsumerStatefulWidget {
  const ChatScreen({super.key, required this.conversationId});

  final String conversationId;

  @override
  ConsumerState<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends ConsumerState<ChatScreen> {
  late final ChatRepository _repo;
  ProviderSubscription<AsyncValue<List<ChatMessage>>>? _sub;
  final _scroll = ScrollController();

  /// Ids already on screen, so only messages that arrive later are read aloud.
  Set<String>? _seen;
  String? _lastMarked;
  int? _olderRequestedAt;

  @override
  void initState() {
    super.initState();
    _repo = ref.read(chatRepositoryProvider);
    _repo.setOpenConversation(widget.conversationId);
    _scroll.addListener(_onScroll);
    _sub = ref.listenManual<AsyncValue<List<ChatMessage>>>(
      messagesProvider(widget.conversationId),
      (_, next) => next.whenData(_onMessages),
      fireImmediately: true,
    );
  }

  @override
  void dispose() {
    _sub?.close();
    _scroll.dispose();
    _repo.setOpenConversation(null);
    super.dispose();
  }

  Future<void> _onMessages(List<ChatMessage> messages) async {
    // Mark read up to the newest message the server knows (FR-CHAT-03).
    final newest = messages
        .where(
          (m) =>
              m.receipt != ChatReceipt.sending &&
              m.receipt != ChatReceipt.failed,
        )
        .firstOrNull;
    if (newest != null && newest.id != _lastMarked) {
      _lastMarked = newest.id;
      unawaited(
        _repo.markRead(widget.conversationId, newest.id).catchError((_) {}),
      );
    }

    // Auto read-aloud of new incoming text in Simple mode (FR-CHAT-08).
    final seen = _seen;
    _seen = {for (final m in messages) m.id};
    if (seen == null) return;
    if (ref.read(uiScaleProvider) != UiScale.simple) return;
    final me = ref.read(myUserIdProvider).valueOrNull;
    final fresh = messages.reversed.where(
      (m) =>
          !seen.contains(m.id) &&
          m.kind == 'text' &&
          !m.isDeleted &&
          !m.isMine(me) &&
          (m.body ?? '').isNotEmpty,
    );
    final voice = ref.read(voiceServiceProvider);
    for (final m in fresh) {
      await voice.speak(m.body!);
    }
  }

  void _onScroll() {
    final pos = _scroll.position;
    // The list is reversed: the top (older messages) is the far end.
    if (pos.pixels < pos.maxScrollExtent - 200) return;
    final count =
        ref.read(messagesProvider(widget.conversationId)).valueOrNull?.length ??
            0;
    if (_olderRequestedAt == count) return;
    _olderRequestedAt = count;
    unawaited(_repo.loadOlder(widget.conversationId).catchError((_) {}));
  }

  Future<void> _openSheet(ChatMessage m, bool mine) async {
    final l10n = context.l10n;
    final now = ref.read(chatClockProvider)().toUtc();
    final canDelete = mine &&
        !m.isDeleted &&
        now.difference(DateTime.parse(m.createdAt)) <= chatDeleteWindow;
    final action = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (c) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _SheetButton(
                icon: Icons.volume_up,
                label: l10n.chat_listen,
                onTap: () => Navigator.pop(c, 'listen'),
              ),
              if (canDelete) ...[
                const SizedBox(height: 8),
                _SheetButton(
                  icon: Icons.delete_outline,
                  label: l10n.chat_deleteForEveryone,
                  danger: true,
                  onTap: () => Navigator.pop(c, 'delete'),
                ),
              ],
            ],
          ),
        ),
      ),
    );
    if (!mounted) return;
    if (action == 'listen') {
      await ref.read(voiceServiceProvider).speak(m.body ?? '');
    } else if (action == 'delete') {
      try {
        await _repo.deleteMine(m.id);
      } on ChatDeleteNotAllowed catch (e) {
        _snack(
          e.reason == 'window_closed'
              ? l10n.chat_deleteTooLate
              : l10n.chat_deleteFailed,
        );
      } catch (_) {
        _snack(l10n.chat_deleteFailed);
      }
    }
  }

  void _snack(String text) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final p = ChatPalette.of(context);
    final style = ref.watch(numeralStyleProvider);
    final lang = Localizations.localeOf(context).languageCode;
    final now = ref.watch(chatClockProvider)();
    final me = ref.watch(myUserIdProvider).valueOrNull;
    final members = ref.watch(membersProvider).valueOrNull ?? const [];
    final byId = {for (final m in members) m.userId: m};
    String nameOf(String? id) => byId[id]?.name ?? '';
    final conversation = ref
        .watch(conversationsProvider)
        .valueOrNull
        ?.where((c) => c.id == widget.conversationId)
        .firstOrNull;
    final messages =
        ref.watch(messagesProvider(widget.conversationId)).valueOrNull ??
            const <ChatMessage>[];
    final myLast = messages.where((m) => m.isMine(me)).firstOrNull;

    // Newest first (the list is reversed), a day chip above each day's oldest message.
    final rows = <Widget>[];
    for (var i = 0; i < messages.length; i++) {
      final m = messages[i];
      rows.add(
        _message(
          context,
          l10n,
          m,
          me: me,
          byId: byId,
          nameOf: nameOf,
          style: style,
          lang: lang,
          isMyLast: identical(m, myLast),
        ),
      );
      final day = dayHeader(m.createdAt, now);
      if (i == messages.length - 1 ||
          dayHeader(messages[i + 1].createdAt, now) != day) {
        rows.add(DayChip(day));
      }
    }

    return Scaffold(
      backgroundColor: p.bg,
      body: SafeArea(
        child: Column(
          children: [
            _Header(
              conversation: conversation,
              members: members,
              me: me,
              onVideo: () {
                final c = conversation;
                final other = c != null && !c.isGroup ? c.otherUserId : null;
                if (other != null) {
                  unawaited(startCallAndOpen(context, ref, other));
                } else {
                  unawaited(showCallPicker(context, ref));
                }
              },
            ),
            Expanded(
              child: ListView.separated(
                controller: _scroll,
                reverse: true,
                padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
                itemCount: rows.length,
                separatorBuilder: (_, __) => const SizedBox(height: 12),
                itemBuilder: (_, i) => rows[i],
              ),
            ),
            _TypingLine(
              conversationId: widget.conversationId,
              me: me,
              nameOf: nameOf,
            ),
            Composer(
              conversationId: widget.conversationId,
              otherUserId: conversation?.isGroup == false
                  ? conversation?.otherUserId
                  : null,
            ),
          ],
        ),
      ),
    );
  }

  Widget _message(
    BuildContext context,
    AppLocalizations l10n,
    ChatMessage m, {
    required String? me,
    required Map<String, Member> byId,
    required NameOf nameOf,
    required NumeralStyle style,
    required String lang,
    required bool isMyLast,
  }) {
    final p = ChatPalette.of(context);
    final mine = m.isMine(me);
    final sender = byId[m.senderId];
    final key = ValueKey('msg-${m.id}');
    final time = chatTime(l10n, m.createdAt, style);
    Widget footer({required Color color}) => ReceiptLabel(
          time: time,
          receipt: isMyLast ? m.receipt : null,
          color: color,
          alignEnd: mine,
        );

    if (m.isCard) {
      final txnId = expenseTxnId(m);
      final state = buzzStateWords(l10n, m, me);
      final text = cardText(l10n, m, nameOf, style);
      return EventCard(
        key: key,
        kind: EventCard.kindOf(m.kind),
        text: state == null ? text : '$text · $state',
        onTap: txnId == null ? null : () => context.push('/txn/$txnId'),
      );
    }
    if (m.isDeleted) {
      return TextBubble(
        key: key,
        text: l10n.chat_deleted,
        deleted: true,
        mine: mine,
        sender: sender,
        senderId: m.senderId,
        footer: footer(color: mine ? p.onMine : p.muted),
      );
    }
    final owner = mine ? l10n.chat_me : possessive(nameOf(m.senderId), lang);
    final durationMs = m.durationMs ?? 0;
    final duration = chatDuration(durationMs, style);
    final mediaId = m.mediaId;
    final rawBytes = m.meta['bytes'];
    final declaredBytes = rawBytes is num ? rawBytes.toInt() : null;
    String downloadLabel(int? bytes) => bytes != null && bytes > 0
        ? l10n.chat_downloadMediaSize(
            chatDigits((bytes / (1024 * 1024)).toStringAsFixed(1), style),
          )
        : l10n.chat_downloadMedia;
    switch (m.kind) {
      case 'voice':
        VoiceBubble bubble({
          Key? key,
          VoidCallback? onTap,
          IconData icon = Icons.play_arrow,
          String? actionLabel,
          String? status,
          double? position,
          Widget? speedControl,
        }) =>
            VoiceBubble(
              key: key,
              caption: l10n.chat_voiceCaption(owner, duration),
              mine: mine,
              sender: sender,
              senderId: m.senderId,
              footer: isMyLast ? footer(color: p.muted) : null,
              messageLabel:
                  l10n.chat_voiceMediaLabel(nameOf(m.senderId), duration),
              onPlay: onTap,
              icon: icon,
              actionLabel: actionLabel,
              status: status,
              position: position,
              speedControl: speedControl,
            );
        if (mediaId == null) return bubble(key: key);
        return ChatMediaAttachment(
          key: key,
          mediaId: mediaId,
          declaredBytes: declaredBytes,
          play: (file) async {
            final player = ref.read(voicePlayerProvider);
            if (player.state.source == file.uri && player.state.isPlaying) {
              await player.pause();
            } else {
              await player.playFile(file);
            }
          },
          builder: (context, file, downloading, needsDownload, bytes, onTap) {
            if (file == null) {
              return bubble(
                onTap: onTap,
                icon: downloading
                    ? Icons.downloading
                    : needsDownload
                        ? Icons.file_download_outlined
                        : Icons.play_arrow,
                actionLabel: needsDownload ? downloadLabel(bytes) : null,
                status: needsDownload ? downloadLabel(bytes) : null,
              );
            }
            final player = ref.read(voicePlayerProvider);
            return StreamBuilder<VoicePlaybackState>(
              stream: player.stateStream,
              initialData: player.state,
              builder: (context, snapshot) {
                final state = snapshot.requireData;
                final active = state.source == file.uri;
                final playing = active && state.isPlaying;
                return StreamBuilder<Duration>(
                  stream: active ? player.positionStream : null,
                  initialData: active ? player.position : Duration.zero,
                  builder: (context, position) => bubble(
                    onTap: onTap,
                    icon: playing ? Icons.pause : Icons.play_arrow,
                    actionLabel: playing ? l10n.chat_pauseMedia : null,
                    status: active && state.hasError
                        ? l10n.chat_mediaPlaybackError
                        : null,
                    position: !active || durationMs <= 0
                        ? null
                        : (position.requireData.inMilliseconds / durationMs)
                            .clamp(0.0, 1.0),
                    speedControl: active
                        ? TextButton(
                            onPressed: () async {
                              try {
                                await player
                                    .setSpeed(state.speed == 1 ? 1.5 : 1);
                              } catch (_) {
                                _snack(l10n.chat_mediaPlaybackError);
                              }
                            },
                            child: Text(
                              chatDigits(
                                state.speed == 1 ? '1×' : '1.5×',
                                style,
                              ),
                            ),
                          )
                        : null,
                  ),
                );
              },
            );
          },
        );
      case 'video':
        VideoBubble bubble({
          Key? key,
          VoidCallback? onTap,
          IconData icon = Icons.play_arrow,
          String? label,
        }) =>
            VideoBubble(
              key: key,
              caption: l10n.chat_videoCaption(owner, duration),
              mine: mine,
              sender: sender,
              senderId: m.senderId,
              onPlay: onTap,
              icon: icon,
              actionLabel: label,
              status: label,
            );
        if (mediaId == null) return bubble(key: key);
        return ChatMediaAttachment(
          key: key,
          mediaId: mediaId,
          declaredBytes: declaredBytes,
          play: (file) => showCachedVideoPlayer(context, file),
          builder: (_, __, downloading, needsDownload, bytes, onTap) => bubble(
            onTap: onTap,
            icon: downloading
                ? Icons.downloading
                : needsDownload
                    ? Icons.file_download_outlined
                    : Icons.play_arrow,
            label: needsDownload ? downloadLabel(bytes) : null,
          ),
        );
    }
    final failed = mine && m.receipt == ChatReceipt.failed;
    return TextBubble(
      key: key,
      text: m.body ?? '',
      mine: mine,
      sender: sender,
      senderId: m.senderId,
      footer: failed
          ? Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                ReceiptLabel(
                  time: time,
                  receipt: ChatReceipt.failed,
                  color: p.onMine,
                  alignEnd: true,
                ),
                const SizedBox(height: 6),
                _RetryButton(
                  key: ValueKey('retry-${m.id}'),
                  label: l10n.chat_retry,
                  onTap: () => unawaited(
                    _repo.retry(m.id).catchError((Object _) {}),
                  ),
                ),
              ],
            )
          : footer(color: mine ? p.onMine : p.muted),
      onLongPress: () => _openSheet(m, mine),
    );
  }
}

/// "আবার পাঠান" under my failed message (T-MOB-40): white pill on the green bubble, 48 dp tall.
class _RetryButton extends StatelessWidget {
  const _RetryButton({super.key, required this.label, required this.onTap});

  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = ChatPalette.of(context);
    return SizedBox(
      height: 48,
      child: OutlinedButton.icon(
        onPressed: onTap,
        icon: Icon(Icons.refresh, size: 22, color: p.onMine),
        label: Text(
          label,
          style: TextStyle(
            fontSize: 16,
            fontWeight: FontWeight.w700,
            color: p.onMine,
          ),
        ),
        style: OutlinedButton.styleFrom(
          side: BorderSide(color: p.onMine, width: 2),
          shape: const StadiumBorder(),
          padding: const EdgeInsets.symmetric(horizontal: 14),
        ),
      ),
    );
  }
}

/// How long "{name} লিখছেন…" stays after a `typing` event (T-MOB-40).
const chatTypingShowFor = Duration(seconds: 4);

/// "{name} লিখছেন…" above the composer for [chatTypingShowFor] after someone else's `typing`
/// event in this conversation; never for a member who hides their presence (they show offline).
class _TypingLine extends ConsumerStatefulWidget {
  const _TypingLine({
    required this.conversationId,
    required this.me,
    required this.nameOf,
  });

  final String conversationId;
  final String? me;
  final NameOf nameOf;

  @override
  ConsumerState<_TypingLine> createState() => _TypingLineState();
}

class _TypingLineState extends ConsumerState<_TypingLine> {
  StreamSubscription<TypingEvent>? _sub;
  Timer? _hide;
  String? _userId;

  @override
  void initState() {
    super.initState();
    _sub = ref.read(chatTypingEventsProvider).listen(
          _onTyping,
          onError: (Object _) {},
        );
  }

  @override
  void dispose() {
    _hide?.cancel();
    unawaited(_sub?.cancel());
    super.dispose();
  }

  void _onTyping(TypingEvent e) {
    if (!mounted || e.conversationId != widget.conversationId) return;
    final me = widget.me ?? ref.read(myUserIdProvider).valueOrNull;
    if (e.userId == me) return;
    final presence = ref.read(presenceProvider)[e.userId];
    // A member who hides their presence shows offline even while typing.
    if (presence != null && !presence.online) return;
    _hide?.cancel();
    _hide = Timer(chatTypingShowFor, () {
      if (mounted) setState(() => _userId = null);
    });
    setState(() => _userId = e.userId);
  }

  @override
  Widget build(BuildContext context) {
    // Watched from the start so presence is loaded when an event comes.
    final presence = ref.watch(presenceProvider);
    final id = _userId;
    if (id == null) return const SizedBox.shrink();
    if (presence[id]?.online == false) return const SizedBox.shrink();
    final name = widget.nameOf(id);
    if (name.isEmpty) return const SizedBox.shrink();
    final p = ChatPalette.of(context);
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(20, 4, 20, 6),
      child: Text(
        context.l10n.chat_typing(name),
        key: const ValueKey('chat-typing'),
        style: TextStyle(
          fontSize: 15,
          fontStyle: FontStyle.italic,
          color: p.muted,
        ),
      ),
    );
  }
}

/// Back 48 dp, title 22 bold, subtitle 13 (member names, or the other person's presence in a
/// 1:1), 56 dp green-tint video button.
class _Header extends StatelessWidget {
  const _Header({
    required this.conversation,
    required this.members,
    required this.me,
    required this.onVideo,
  });

  final ConversationSummary? conversation;
  final List<Member> members;
  final String? me;
  final VoidCallback onVideo;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final p = ChatPalette.of(context);
    final c = conversation;
    final direct = c != null && !c.isGroup;
    final other = direct
        ? members.where((m) => m.userId == c.otherUserId).firstOrNull
        : null;
    final title = c?.title ?? l10n.chat_everyone;
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 10),
      decoration: BoxDecoration(
        color: p.header,
        border: Border(bottom: BorderSide(color: p.border)),
      ),
      child: Row(
        children: [
          Semantics(
            button: true,
            label: l10n.chat_back,
            excludeSemantics: true,
            child: InkResponse(
              onTap: () => Navigator.maybePop(context),
              radius: 28,
              child: SizedBox(
                width: 48,
                height: 56,
                child: Icon(Icons.chevron_left, size: 34, color: p.ink),
              ),
            ),
          ),
          const SizedBox(width: 4),
          Expanded(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 22,
                    fontWeight: FontWeight.w700,
                    color: p.ink,
                  ),
                ),
                if (other != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 2),
                    child: MemberAvatar(
                      m: other,
                      size: 24,
                      live: true,
                      showLabel: true,
                    ),
                  )
                else if (members.isNotEmpty)
                  Text(
                    members.map((m) => m.name).join(', '),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 13, color: p.muted),
                  ),
              ],
            ),
          ),
          const SizedBox(width: 4),
          Semantics(
            button: true,
            label: l10n.chat_videoCall,
            excludeSemantics: true,
            child: Material(
              color: p.greenTint,
              shape: const CircleBorder(),
              child: InkWell(
                customBorder: const CircleBorder(),
                onTap: onVideo,
                child: SizedBox(
                  width: 56,
                  height: 56,
                  child: Icon(
                    Icons.videocam_outlined,
                    size: 28,
                    color: p.onGreenTint,
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _SheetButton extends StatelessWidget {
  const _SheetButton({
    required this.icon,
    required this.label,
    required this.onTap,
    this.danger = false,
  });

  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final bool danger;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final color = danger ? scheme.error : scheme.onSurface;
    return SizedBox(
      height: 56,
      child: OutlinedButton.icon(
        onPressed: onTap,
        icon: Icon(icon, size: 26, color: color),
        label: Text(
          label,
          style: TextStyle(
            fontSize: 18,
            fontWeight: FontWeight.w600,
            color: color,
          ),
        ),
        style: OutlinedButton.styleFrom(
          alignment: Alignment.centerLeft,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
          ),
        ),
      ),
    );
  }
}
