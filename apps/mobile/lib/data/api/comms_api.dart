import '../../domain/models/api/common.dart';
import '../../domain/models/api/comms.dart';
import 'api_transport.dart';

/// `GET /v1/families/:id/conversations` (T-COMM-04): the items and the tab badge total.
class ConversationList {
  final List<Conversation> items;
  final int totalUnread;
  const ConversationList(this.items, this.totalUnread);
}

class CommsApi {
  final ApiTransport _t;
  CommsApi(this._t);

  Future<List<Conversation>> conversations(String familyId) async =>
      (await conversationList(familyId)).items;

  /// The list with `totalUnread`. Accepts the `{totalUnread, items}` object of T-COMM-04 and a
  /// bare list.
  Future<ConversationList> conversationList(String familyId) async {
    final json = await _t.send('GET', '/v1/families/$familyId/conversations');
    if (json is Map<String, dynamic>) {
      final items = decodeList(json['items'], Conversation.fromJson);
      final total = json['totalUnread'];
      return ConversationList(
        items,
        total is int ? total : items.fold(0, (s, c) => s + c.unread),
      );
    }
    final items = decodeList(json, Conversation.fromJson);
    return ConversationList(items, items.fold(0, (s, c) => s + c.unread));
  }

  /// Opens (or returns) the direct conversation with [withUserId].
  Future<Conversation> openDirect(String familyId, String withUserId) async =>
      Conversation.fromJson(
        await _t.send(
          'POST',
          '/v1/families/$familyId/conversations',
          body: {'withUserId': withUserId},
        ) as Map<String, dynamic>,
      );

  /// Newest first, up to 50 per page; [cursor] is a message id.
  Future<Page<Message>> messages(
    String conversationId, {
    String? cursor,
  }) async =>
      Page.fromJson(
        await _t.send(
          'GET',
          '/v1/conversations/$conversationId/messages${cursor == null ? '' : '?cursor=$cursor'}',
        ) as Map<String, dynamic>,
        Message.fromJson,
      );

  /// Body `{id: <client UUID>, body}`; the same id twice returns the same message.
  Future<Message> sendMessage(
    String conversationId,
    Map<String, dynamic> body,
  ) async =>
      Message.fromJson(
        await _t.send(
          'POST',
          '/v1/conversations/$conversationId/messages',
          body: body,
        ) as Map<String, dynamic>,
      );

  Future<void> markRead(String conversationId, String upToMessageId) async {
    await _t.send(
      'POST',
      '/v1/conversations/$conversationId/read',
      body: {'upTo': upToMessageId},
    );
  }

  /// Deletes my own message for everyone (within 24 h, FR-CHAT-07).
  Future<void> deleteMessage(String messageId) async {
    await _t.send('DELETE', '/v1/messages/$messageId');
  }

  /// `POST /v1/conversations/:id/voice-notes {clientId, durationMs, bytes, mime}` (SRS §8.3):
  /// a presigned `PUT` valid 10 minutes. Every attempt asks for a fresh one.
  Future<VoiceNoteUpload> presignVoiceNote(
    String conversationId,
    Map<String, dynamic> body,
  ) async =>
      VoiceNoteUpload.fromJson(
        await _t.send(
          'POST',
          '/v1/conversations/${Uri.encodeComponent(conversationId)}/voice-notes',
          body: body,
        ) as Map<String, dynamic>,
      );

  /// `POST /v1/voice-notes/:id/confirm {clientId}`: the message appears now.
  Future<Message> confirmVoiceNote(String mediaId, String clientId) async =>
      Message.fromJson(
        await _t.send(
          'POST',
          '/v1/voice-notes/${Uri.encodeComponent(mediaId)}/confirm',
          body: {'clientId': clientId},
        ) as Map<String, dynamic>,
      );

  /// `POST /v1/conversations/:id/video-messages {clientId, durationMs, bytes, mime, thumbBytes}`
  /// (T-COMM-14): two presigned `PUT`s, the clip and its poster.
  Future<VideoMessageUpload> presignVideoMessage(
    String conversationId,
    Map<String, dynamic> body,
  ) async =>
      VideoMessageUpload.fromJson(
        await _t.send(
          'POST',
          '/v1/conversations/${Uri.encodeComponent(conversationId)}/video-messages',
          body: body,
        ) as Map<String, dynamic>,
      );

  /// `POST /v1/video-messages/:id/confirm {clientId}`: the message appears now.
  Future<Message> confirmVideoMessage(String mediaId, String clientId) async =>
      Message.fromJson(
        await _t.send(
          'POST',
          '/v1/video-messages/${Uri.encodeComponent(mediaId)}/confirm',
          body: {'clientId': clientId},
        ) as Map<String, dynamic>,
      );

  Future<MediaDownload> mediaDownload(String mediaId) async =>
      MediaDownload.fromJson(
        await _t.send('GET', '/v1/media/${Uri.encodeComponent(mediaId)}')
            as Map<String, dynamic>,
      );

  /// `GET /v1/nudge-phrases?locale=` (T-COMM-08): `{items:[{id, text, textBn, textEn}]}` in
  /// catalogue order (also accepts a bare list). `sort` is the position when the server sends
  /// none. Rows without an id or Bangla text are skipped.
  Future<List<NudgePhrase>> nudgePhrases({String locale = 'bn'}) async {
    final json = await _t.send('GET', '/v1/nudge-phrases?locale=$locale');
    final rows = json is Map ? json['items'] : json;
    if (rows is! List) return const [];
    final out = <NudgePhrase>[];
    for (final r in rows) {
      if (r is! Map) continue;
      final id = r['id'];
      final bn = r['textBn'] ?? (locale == 'bn' ? r['text'] : null);
      final en = r['textEn'] ?? (locale == 'en' ? r['text'] : null);
      if (id is! String || id.isEmpty || bn is! String || bn.isEmpty) continue;
      final sort = r['sort'];
      out.add(
        NudgePhrase(
          id: id,
          textBn: bn,
          textEn: en is String ? en : bn,
          sort: sort is int ? sort : out.length + 1,
        ),
      );
    }
    return out;
  }

  /// `POST /v1/families/:id/nudges {recipientIds, phraseId, intensity}` (T-COMM-09). Returns the
  /// raw body: `{items:[{nudgeId, recipientId, state, quietNow}]}` (or `{nudges:[{id, …}]}`).
  Future<Object?> sendNudge(String familyId, Map<String, dynamic> body) =>
      _t.send('POST', '/v1/families/$familyId/nudges', body: body);

  Future<void> replyNudge(String nudgeId, String reply) async {
    await _t.send('POST', '/v1/nudges/$nudgeId/reply', body: {'reply': reply});
  }

  /// The card of a received buzz was opened (FR-NUDGE-04).
  Future<void> markNudgeSeen(String nudgeId) async {
    await _t.send('POST', '/v1/nudges/$nudgeId/seen', body: const {});
  }

  Future<IceServers> iceServers() async => IceServers.fromJson(
        await _t.send('GET', '/v1/rtc/ice') as Map<String, dynamic>,
      );
}
