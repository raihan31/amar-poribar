import 'package:json_annotation/json_annotation.dart';

part 'comms.g.dart';

// Shapes follow SRS 6.1 (module comms). No server route exists yet, so there
// are no shared fixtures for these; they are not covered by the contract test.

/// One item of `GET /v1/families/:id/conversations` (T-COMM-04).
@JsonSerializable(explicitToJson: true)
class Conversation {
  final String id;
  final String? familyId;
  final String kind; // group | direct
  final String? key;
  final String? title;
  final int unread;
  final ConversationLast? last;
  final List<ConversationMember> members;
  const Conversation({
    required this.id,
    this.familyId,
    required this.kind,
    this.key,
    this.title,
    this.unread = 0,
    this.last,
    this.members = const [],
  });
  factory Conversation.fromJson(Map<String, dynamic> j) =>
      _$ConversationFromJson(j);
  Map<String, dynamic> toJson() => _$ConversationToJson(this);
}

/// The newest message of a conversation, as the list shows it.
@JsonSerializable(explicitToJson: true)
class ConversationLast {
  final String id;
  final String kind;
  final String? preview;
  final String? senderId;
  final String createdAt;
  const ConversationLast({
    required this.id,
    required this.kind,
    this.preview,
    this.senderId,
    required this.createdAt,
  });
  factory ConversationLast.fromJson(Map<String, dynamic> j) =>
      _$ConversationLastFromJson(j);
  Map<String, dynamic> toJson() => _$ConversationLastToJson(this);
}

@JsonSerializable(explicitToJson: true)
class ConversationMember {
  final String userId;
  final String? displayName;
  const ConversationMember({required this.userId, this.displayName});
  factory ConversationMember.fromJson(Map<String, dynamic> j) =>
      _$ConversationMemberFromJson(j);
  Map<String, dynamic> toJson() => _$ConversationMemberToJson(this);
}

/// Who has read one of my messages (T-COMM-06).
@JsonSerializable(explicitToJson: true)
class MessageReceipt {
  final String userId;
  final String? readAt;
  const MessageReceipt({required this.userId, this.readAt});
  factory MessageReceipt.fromJson(Map<String, dynamic> j) =>
      _$MessageReceiptFromJson(j);
  Map<String, dynamic> toJson() => _$MessageReceiptToJson(this);
}

/// A chat message (SRS §8.2, T-COMM-05). [senderId] is null for system cards.
@JsonSerializable(explicitToJson: true)
class Message {
  final String id;
  final String conversationId;
  final String? clientId;
  final String? senderId;
  final String kind; // text | voice | video | system
  final String? body;
  final String? mediaId;
  final int? durationMs;
  final Map<String, dynamic> meta;
  final String createdAt;
  final String? deletedAt;
  final List<MessageReceipt> receipts;
  const Message({
    required this.id,
    required this.conversationId,
    this.clientId,
    this.senderId,
    required this.kind,
    this.body,
    this.mediaId,
    this.durationMs,
    this.meta = const {},
    required this.createdAt,
    this.deletedAt,
    this.receipts = const [],
  });
  factory Message.fromJson(Map<String, dynamic> j) => _$MessageFromJson(j);
  Map<String, dynamic> toJson() => _$MessageToJson(this);
}

/// Short-lived authorization to download a chat attachment.
class MediaDownload {
  const MediaDownload({
    required this.url,
    required this.expiresAt,
    this.contentType,
    this.bytes,
  });

  final Uri url;
  final DateTime expiresAt;
  final String? contentType;
  final int? bytes;

  factory MediaDownload.fromJson(Map<String, dynamic> json) => MediaDownload(
        url: Uri.parse(json['url'] as String),
        expiresAt: DateTime.parse(json['expiresAt'] as String),
        contentType: json['contentType'] as String?,
        bytes: (json['bytes'] as num?)?.toInt(),
      );
}

/// Presigned upload of a voice note: `{mediaId, upload: {url, method: PUT, headers, expiresAt}}`.
class VoiceNoteUpload {
  const VoiceNoteUpload({
    required this.mediaId,
    required this.url,
    this.headers = const {},
    this.expiresAt,
  });

  final String mediaId;
  final Uri url;
  final Map<String, String> headers;
  final DateTime? expiresAt;

  factory VoiceNoteUpload.fromJson(Map<String, dynamic> json) {
    final upload = json['upload'] as Map<String, dynamic>;
    final expires = upload['expiresAt'] as String?;
    return VoiceNoteUpload(
      mediaId: json['mediaId'] as String,
      url: Uri.parse(upload['url'] as String),
      headers: {
        for (final e in (upload['headers'] as Map? ?? const {}).entries)
          e.key as String: e.value as String,
      },
      expiresAt: expires == null ? null : DateTime.parse(expires),
    );
  }
}

/// A presigned `PUT` target: `{url, method, headers, expiresAt}`.
class PresignedPut {
  const PresignedPut({required this.url, this.headers = const {}});

  final Uri url;
  final Map<String, String> headers;

  factory PresignedPut.fromJson(Map<String, dynamic> json) => PresignedPut(
        url: Uri.parse(json['url'] as String),
        headers: {
          for (final e in (json['headers'] as Map? ?? const {}).entries)
            e.key as String: e.value as String,
        },
      );
}

/// Presigned upload of a video message (T-MOB-67):
/// `{mediaId, uploads: {video: {...}, video_thumb: {...}}}`.
class VideoMessageUpload {
  const VideoMessageUpload({
    required this.mediaId,
    required this.video,
    required this.thumb,
  });

  final String mediaId;
  final PresignedPut video;
  final PresignedPut thumb;

  factory VideoMessageUpload.fromJson(Map<String, dynamic> json) {
    final uploads = json['uploads'] as Map<String, dynamic>;
    return VideoMessageUpload(
      mediaId: json['mediaId'] as String,
      video: PresignedPut.fromJson(uploads['video'] as Map<String, dynamic>),
      thumb:
          PresignedPut.fromJson(uploads['video_thumb'] as Map<String, dynamic>),
    );
  }
}

@JsonSerializable(explicitToJson: true)
class Nudge {
  final String id;
  final String familyId;
  final String senderId;
  final String recipientId;
  final String phraseId;
  final int intensity;
  final String state; // sent | delivered | seen | replied
  final String? reply; // coming | later | call
  final String createdAt;
  const Nudge({
    required this.id,
    required this.familyId,
    required this.senderId,
    required this.recipientId,
    required this.phraseId,
    required this.intensity,
    required this.state,
    this.reply,
    required this.createdAt,
  });
  factory Nudge.fromJson(Map<String, dynamic> j) => _$NudgeFromJson(j);
  Map<String, dynamic> toJson() => _$NudgeToJson(this);
}

@JsonSerializable(explicitToJson: true)
class NudgePhrase {
  final String id;
  final String textBn;
  final String textEn;
  final int sort;
  const NudgePhrase({
    required this.id,
    required this.textBn,
    required this.textEn,
    required this.sort,
  });
  factory NudgePhrase.fromJson(Map<String, dynamic> j) =>
      _$NudgePhraseFromJson(j);
  Map<String, dynamic> toJson() => _$NudgePhraseToJson(this);
}

/// `GET /v1/nudge-phrases`.
@JsonSerializable(explicitToJson: true)
class PhraseCatalogue {
  final List<NudgePhrase> items;
  const PhraseCatalogue({required this.items});
  factory PhraseCatalogue.fromJson(Map<String, dynamic> j) =>
      _$PhraseCatalogueFromJson(j);
  Map<String, dynamic> toJson() => _$PhraseCatalogueToJson(this);
}

@JsonSerializable(explicitToJson: true)
class IceServer {
  final List<String> urls;
  final String? username;
  final String? credential;
  const IceServer({required this.urls, this.username, this.credential});
  factory IceServer.fromJson(Map<String, dynamic> j) => _$IceServerFromJson(j);
  Map<String, dynamic> toJson() => _$IceServerToJson(this);
}

/// `GET /v1/rtc/ice`.
@JsonSerializable(explicitToJson: true)
class IceServers {
  final List<IceServer> iceServers;
  final int ttlSeconds;
  const IceServers({required this.iceServers, required this.ttlSeconds});
  factory IceServers.fromJson(Map<String, dynamic> j) =>
      _$IceServersFromJson(j);
  Map<String, dynamic> toJson() => _$IceServersToJson(this);
}
