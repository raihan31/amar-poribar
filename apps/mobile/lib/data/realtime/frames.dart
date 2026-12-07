/// Frames of the realtime socket `GET /v1/ws` (SRS §5.4).
///
/// Envelope: `{ "t":"<type>", "id":"<uuid>", "ts":"<iso>", ...payload }`. Unknown types are
/// ignored. Frames carrying a whole object (`msg`, `inbox`, `shopping.item`) put it under one key
/// (`message`, `item`) so its `id` never clashes with the envelope `id` (matches the web client's
/// `apps/web/lib/realtime/protocol.ts`). Server→client frames become [RealtimeEvent]s; client→server frames are built with
/// [ClientFrame].
library;

/// A frame the server sent. [id] and [ts] come from the envelope when present.
sealed class RealtimeEvent {
  const RealtimeEvent({this.id, this.ts});

  /// Envelope id (for `ack`/`err` the id of the client frame they answer).
  final String? id;

  /// Envelope time (ISO 8601), when the server sent one.
  final String? ts;

  /// The event for a decoded frame, or null when the type is unknown or the frame is malformed
  /// (both are ignored, never thrown).
  static RealtimeEvent? parse(Map<String, dynamic> j) {
    final t = j['t'];
    if (t is! String) return null;
    final id = _str(j['id']);
    final ts = _str(j['ts']);
    try {
      switch (t) {
        case 'nudge':
          // `from` is `{id, name}` (T-WEB-32); a plain id string is still accepted.
          final from = j['from'];
          final String fromId;
          String? fromName;
          if (from is Map) {
            fromId = _req(Map<String, dynamic>.from(from), 'id');
            fromName = _str(from['name']);
          } else {
            fromId = _req(j, 'from');
          }
          return NudgeEvent(
            id: id,
            ts: ts,
            nudgeId: _req(j, 'nudgeId'),
            from: fromId,
            fromName: fromName,
            phraseId: _req(j, 'phraseId'),
            phrase: _str(j['phrase']) ?? '',
            intensity: _str(j['intensity']) ?? 'normal',
            quiet: j['quiet'] == true,
          );
        case 'nudge.state':
          return NudgeStateEvent(
            id: id,
            ts: ts,
            nudgeId: _req(j, 'nudgeId'),
            state: _req(j, 'state'),
            reply: _str(j['reply']),
          );
        case 'msg':
          final m = _object(j, 'message');
          if (m == null ||
              _str(m['id']) == null ||
              _str(m['conversationId']) == null) {
            return null;
          }
          return MessageEvent(id: id, ts: ts, message: m);
        case 'msg.receipt':
          return ReceiptEvent(
            id: id,
            ts: ts,
            conversationId: _req(j, 'conversationId'),
            userId: _req(j, 'userId'),
            upTo: _req(j, 'upTo'),
          );
        case 'msg.deleted':
          return MessageDeletedEvent(
            id: id,
            ts: ts,
            messageId: _req(j, 'messageId'),
            conversationId: _str(j['conversationId']),
          );
        case 'presence':
          final online = j['online'];
          if (online is! bool) return null;
          return PresenceEvent(
            id: id,
            ts: ts,
            userId: _req(j, 'userId'),
            online: online,
          );
        case 'typing':
          return TypingEvent(
            id: id,
            ts: ts,
            conversationId: _req(j, 'conversationId'),
            userId: _req(j, 'userId'),
          );
        case 'inbox':
          final item = _object(j, 'item');
          if (item == null || _str(item['id']) == null) return null;
          return InboxEvent(id: id, ts: ts, item: item);
        case 'shopping.item':
          final item = _object(j, 'item');
          if (item == null || _str(item['id']) == null) return null;
          return ShoppingItemEvent(
            id: id,
            ts: ts,
            listId: _str(j['listId']) ?? _str(item['listId']),
            item: item,
            op: _str(j['op']) ??
                (item['deletedAt'] != null ? 'delete' : 'upsert'),
          );
        case 'ack':
          if (id == null) return null;
          return AckEvent(id: id, ts: ts);
        case 'err':
          return ErrEvent(
            id: id,
            ts: ts,
            code: _str(j['code']) ?? 'unknown',
            message: _str(j['message']),
          );
        case 'pong':
          return PongEvent(id: id, ts: ts);
        default:
          if (callSignalTypes.contains(t)) {
            return CallSignalEvent(
              id: id,
              ts: ts,
              type: t,
              payload: _payload(j),
            );
          }
          return null;
      }
    } on FormatException {
      return null;
    }
  }
}

/// Call signalling types, both directions (WebRTC, T-MOB-68).
const callSignalTypes = {
  'call.invite',
  'call.cancel',
  'call.accepted',
  'call.rejected',
  'call.offer',
  'call.answer',
  'call.ice',
  'call.end',
};

/// Call signalling types the client sends (T-COMM-17): `call.accept` / `call.reject` go only
/// client→server; the server answers with `call.accepted` / `call.rejected`.
const clientCallSignalTypes = {
  'call.invite',
  'call.accept',
  'call.reject',
  'call.offer',
  'call.answer',
  'call.ice',
  'call.end',
};

/// `nudge`: someone buzzed this user.
final class NudgeEvent extends RealtimeEvent {
  const NudgeEvent({
    super.id,
    super.ts,
    required this.nudgeId,
    required this.from,
    required this.phraseId,
    required this.phrase,
    required this.intensity,
    this.fromName,
    this.quiet = false,
  });
  final String nudgeId;

  /// The sender's user id.
  final String from;

  /// The sender's display name, when the server sent `from` as `{id, name}`.
  final String? fromName;
  final String phraseId;
  final String phrase;
  final String intensity;

  /// The recipient's quiet hours apply now: no vibration or sound (FR-NUDGE-06).
  final bool quiet;
}

/// `nudge.state`: a buzz this user sent was delivered, seen or replied to.
final class NudgeStateEvent extends RealtimeEvent {
  const NudgeStateEvent({
    super.id,
    super.ts,
    required this.nudgeId,
    required this.state,
    this.reply,
  });
  final String nudgeId;

  /// `delivered` | `seen` | `replied`.
  final String state;
  final String? reply;
}

/// `msg`: a full message object under `message` (shape of `GET /v1/conversations/:id/messages` items).
final class MessageEvent extends RealtimeEvent {
  const MessageEvent({super.id, super.ts, required this.message});
  final Map<String, dynamic> message;

  String get messageId => message['id'] as String;
  String get conversationId => message['conversationId'] as String;
}

/// `msg.receipt`: [userId] has read [conversationId] up to message [upTo].
final class ReceiptEvent extends RealtimeEvent {
  const ReceiptEvent({
    super.id,
    super.ts,
    required this.conversationId,
    required this.userId,
    required this.upTo,
  });
  final String conversationId;
  final String userId;
  final String upTo;
}

/// `msg.deleted`.
final class MessageDeletedEvent extends RealtimeEvent {
  const MessageDeletedEvent({
    super.id,
    super.ts,
    required this.messageId,
    this.conversationId,
  });
  final String messageId;

  /// Sent by the server when known.
  final String? conversationId;
}

/// `presence`: a family member came online or went offline.
final class PresenceEvent extends RealtimeEvent {
  const PresenceEvent({
    super.id,
    super.ts,
    required this.userId,
    required this.online,
  });
  final String userId;
  final bool online;
}

/// `typing`: [userId] is typing in [conversationId].
final class TypingEvent extends RealtimeEvent {
  const TypingEvent({
    super.id,
    super.ts,
    required this.conversationId,
    required this.userId,
  });
  final String conversationId;
  final String userId;
}

/// `inbox`: a new notification item (shape of `GET /v1/inbox` items).
final class InboxEvent extends RealtimeEvent {
  const InboxEvent({super.id, super.ts, required this.item});
  final Map<String, dynamic> item;
}

/// `shopping.item`: `{item, listId?, op?}` (T-SHOP-02; object under `item`).
final class ShoppingItemEvent extends RealtimeEvent {
  const ShoppingItemEvent({
    super.id,
    super.ts,
    required this.listId,
    required this.item,
    required this.op,
  });

  /// From the frame, else from `item.listId`; null when neither has it.
  final String? listId;
  final Map<String, dynamic> item;

  /// `upsert` | `delete` (frame `op`, else `delete` when the item has `deletedAt`).
  final String op;
}

/// `call.*` WebRTC signalling; [payload] is the frame without `t`, `id` and `ts`.
final class CallSignalEvent extends RealtimeEvent {
  const CallSignalEvent({
    super.id,
    super.ts,
    required this.type,
    required this.payload,
  });
  final String type;
  final Map<String, dynamic> payload;
}

/// `ack`: the client frame [id] was applied.
final class AckEvent extends RealtimeEvent {
  const AckEvent({required String super.id, super.ts});
}

/// `err`: the client frame [id] (or the connection, when null) was refused with [code]
/// (`unauthorized`, `forbidden`, `not_found`, `invalid`, `rate_limited`, `busy`).
final class ErrEvent extends RealtimeEvent {
  const ErrEvent({super.id, super.ts, required this.code, this.message});
  final String code;

  /// Developer text from the server; never shown to users.
  final String? message;
}

/// `pong`: answer to the heartbeat `ping`.
final class PongEvent extends RealtimeEvent {
  const PongEvent({super.id, super.ts});
}

/// A frame the client sends. `RealtimeClient.send` adds the `id`.
class ClientFrame {
  const ClientFrame._(this.type, [this.payload = const {}]);

  final String type;
  final Map<String, Object?> payload;

  /// First frame on every connection (within 5 s).
  factory ClientFrame.auth({
    required String token,
    required String deviceId,
    String? familyId,
  }) =>
      ClientFrame._('auth', {
        'token': token,
        'deviceId': deviceId,
        if (familyId != null) 'familyId': familyId,
      });

  /// In-band token refresh: `auth.refresh`.
  factory ClientFrame.authRefresh(String token) =>
      ClientFrame._('auth.refresh', {'token': token});

  /// Heartbeat, every 25 s.
  factory ClientFrame.ping() => const ClientFrame._('ping');

  /// "Typing…" in a conversation.
  factory ClientFrame.typing(String conversationId) =>
      ClientFrame._('typing', {'conversationId': conversationId});

  /// Read receipt: everything in [conversationId] up to [upTo] (a message id) was read.
  factory ClientFrame.msgRead(String conversationId, String upTo) =>
      ClientFrame._(
        'msg.read',
        {'conversationId': conversationId, 'upTo': upTo},
      );

  /// WebRTC signalling; [type] is one of [clientCallSignalTypes].
  factory ClientFrame.callSignal(String type, Map<String, Object?> payload) {
    if (!clientCallSignalTypes.contains(type)) {
      throw ArgumentError.value(type, 'type', 'not a call.* signal type');
    }
    return ClientFrame._(type, Map.unmodifiable(payload));
  }

  /// Hide or show my presence to the family (FR-PRES-02).
  factory ClientFrame.presenceHide({bool hidden = true}) =>
      ClientFrame._('presence.hide', {'hidden': hidden});

  /// True for frames the server acknowledges (state-changing ones). `ping` and `typing` are
  /// fire-and-forget.
  bool get expectsAck => type != 'ping' && type != 'typing';

  Map<String, Object?> toJson({String? id}) => {
        't': type,
        if (id != null) 'id': id,
        ...payload,
      };
}

String? _str(Object? v) => v is String ? v : null;

String _req(Map<String, dynamic> j, String key) {
  final v = j[key];
  if (v is String && v.isNotEmpty) return v;
  throw FormatException('missing $key');
}

/// The frame without its envelope fields.
Map<String, dynamic> _payload(Map<String, dynamic> j) =>
    Map<String, dynamic>.from(j)..removeWhere((k, _) => k == 't' || k == 'ts');

/// The object a frame carries under [key] (`message`, `item`): never spread into the envelope,
/// so its own `id` does not clash with the envelope `id`.
Map<String, dynamic>? _object(Map<String, dynamic> j, String key) {
  final v = j[key];
  return v is Map ? Map<String, dynamic>.from(v) : null;
}
