import 'dart:io';

import '../../../data/realtime/catch_up.dart';

/// Family chat (FR-CHAT-01, -02, -04, -06; SRS §8.2). Server-authoritative and append-only
/// (DEC-14): the phone keeps the last [chatCacheLimit] messages per conversation in Drift so the
/// tab opens instantly and works offline, and fetches what it missed in [catchUp].
abstract class ChatRepository implements CatchUp {
  /// Conversations of the active family, newest activity first.
  Stream<List<ConversationSummary>> watchConversations();

  /// Newest first, at most the last [chatCacheLimit] cached.
  Stream<List<ChatMessage>> watchMessages(String conversationId);

  /// Fetches the page before the oldest cached message (`GET …/messages?cursor=`).
  Future<void> loadOlder(String conversationId);

  /// Queues a text message (shown as `sending` at once) and sends it when online. Returns the
  /// client id (a UUID, so retries never duplicate, FR-CHAT-02).
  Future<String> sendText(String conversationId, String body);

  /// Queues the voice note recorded in [file] (shown as a `sending` voice bubble at once); the
  /// outbox uploads it (presign, `PUT`, confirm) and deletes the file afterwards (T-MOB-45).
  Future<String> sendVoice(String conversationId, File file, int durationMs);

  /// Queues the compressed clip in [file] with its poster [thumb] (a `sending` video bubble at
  /// once); the outbox uploads both and deletes them afterwards (T-MOB-67).
  Future<String> sendVideo(
    String conversationId,
    File file,
    File thumb,
    int durationMs,
  );

  /// Everything in [conversationId] up to [upToMessageId] is read: resets `unread`.
  Future<void> markRead(String conversationId, String upToMessageId);

  /// Deletes my own message for everyone, only within 24 h (FR-CHAT-07). Throws
  /// [ChatDeleteNotAllowed] otherwise.
  Future<void> deleteMine(String messageId);

  /// Returns the direct conversation with [userId], opening it on the server when needed.
  Future<String> openDirect(String userId);

  /// Sum of unread messages, for the কথা tab badge.
  Stream<int> watchTotalUnread();

  /// The conversation on screen (null when none): its incoming messages do not count as unread.
  void setOpenConversation(String? conversationId);

  /// Sends queued messages in order per conversation; a conversation stops at the first one
  /// that cannot be sent now (T-MOB-40, `OutboxWorker`).
  Future<void> flushOutbox();

  /// Queues my [ChatReceipt.failed] message [clientId] again ("আবার পাঠান", T-MOB-40).
  Future<void> retry(String clientId);

  void dispose();
}

/// Messages kept per conversation (FR-CHAT-06).
const chatCacheLimit = 500;

/// Longest text message (FR-CHAT-02).
const chatMaxTextLength = 2000;

/// Window in which the sender may delete a message (FR-CHAT-07).
const chatDeleteWindow = Duration(hours: 24);

/// Preview of a deleted last message; the same words the server uses (T-COMM-04).
const chatDeletedPreview = 'মুছে ফেলা হয়েছে';

/// Delivery state of my own message, in the order it advances.
enum ChatReceipt {
  sending,
  sent,
  delivered,
  read,
  failed;

  static ChatReceipt parse(String s) =>
      ChatReceipt.values.firstWhere((r) => r.name == s, orElse: () => sent);
}

/// One row of the conversation list.
class ConversationSummary {
  const ConversationSummary({
    required this.id,
    required this.familyId,
    required this.kind,
    required this.title,
    this.otherUserId,
    this.lastMessageId,
    this.lastPreview = '',
    this.lastKind = 'text',
    this.lastAt,
    this.unread = 0,
    this.lastReadMessageId,
  });

  final String id;
  final String familyId;

  /// `group` | `direct`.
  final String kind;

  /// "সবাই" or the other person's name.
  final String title;
  final String? otherUserId;
  final String? lastMessageId;

  /// Text of the last text message (or the server's card text); empty for voice and video, whose
  /// words the list builds from [lastKind].
  final String lastPreview;

  /// `text | voice | video | nudge | expense | call | system`.
  final String lastKind;
  final String? lastAt;
  final int unread;
  final String? lastReadMessageId;

  bool get isGroup => kind == 'group';
}

/// One message or system card. Cards (`nudge`, `expense`, `call`, `system`) keep their parts in
/// [meta] and are formatted by the screen.
class ChatMessage {
  const ChatMessage({
    required this.id,
    required this.conversationId,
    this.clientId,
    required this.senderId,
    required this.kind,
    this.body,
    this.mediaId,
    this.durationMs,
    this.meta = const {},
    required this.createdAt,
    this.deletedAt,
    this.receipt = ChatReceipt.sent,
  });

  final String id;
  final String conversationId;
  final String? clientId;

  /// Empty for system cards.
  final String senderId;

  /// `text | voice | video | nudge | expense | call | system`.
  final String kind;

  /// Null once deleted: the screen then shows [chatDeletedPreview].
  final String? body;
  final String? mediaId;
  final int? durationMs;
  final Map<String, dynamic> meta;
  final String createdAt;
  final String? deletedAt;
  final ChatReceipt receipt;

  bool get isDeleted => deletedAt != null;
  bool get isCard =>
      kind == 'nudge' ||
      kind == 'expense' ||
      kind == 'call' ||
      kind == 'system';
  bool isMine(String? myUserId) => myUserId != null && senderId == myUserId;
}

/// Why [ChatRepository.deleteMine] refused: `not_mine`, `window_closed` or `not_found`.
class ChatDeleteNotAllowed implements Exception {
  const ChatDeleteNotAllowed(this.reason);
  final String reason;

  @override
  String toString() => 'ChatDeleteNotAllowed($reason)';
}
