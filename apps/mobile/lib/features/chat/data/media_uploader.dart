import 'dart:io';

import 'package:http/http.dart' as http;

import '../../../core/video/video_compressor.dart' show videoMime;
import '../../../data/api/api_exception.dart';
import '../../../data/api/comms_api.dart';
import '../../../domain/models/api/comms.dart';

enum MediaKind { voice, video }

/// What the server holds after an upload: the media row and the message it created.
class MediaRef {
  const MediaRef(this.mediaId, this.message);
  final String mediaId;
  final Message message;
}

/// Longest voice note and its largest file (FR-VNOTE-01, -02; AC-21).
const voiceMaxDurationMs = 60000;
const voiceMaxBytes = 600000;
const voiceMime = 'audio/mp4';

/// Uploads a recording (a voice note, or a video with its poster in [thumb]): presign, `PUT` to storage, confirm (SRS §8.3). [clientId] is the
/// outbox row's id, so a retry never makes a second message. Each call asks for a **fresh**
/// presigned URL.
abstract class MediaUploader {
  Future<MediaRef> upload(
    MediaKind kind,
    File file,
    int durationMs, {
    required String conversationId,
    required String clientId,
    File? thumb,
  });
}

class HttpMediaUploader implements MediaUploader {
  HttpMediaUploader(this._api, this._client);

  final CommsApi _api;
  final http.Client _client;

  @override
  Future<MediaRef> upload(
    MediaKind kind,
    File file,
    int durationMs, {
    required String conversationId,
    required String clientId,
    File? thumb,
  }) async {
    if (kind == MediaKind.video) {
      return _uploadVideo(
        file,
        thumb,
        durationMs,
        conversationId: conversationId,
        clientId: clientId,
      );
    }
    final bytes = await file.readAsBytes();
    final presign = await _api.presignVoiceNote(conversationId, {
      'clientId': clientId,
      'durationMs': durationMs,
      'bytes': bytes.length,
      'mime': voiceMime,
    });
    final res = await _client.put(
      presign.url,
      headers: presign.headers,
      body: bytes,
    );
    if (res.statusCode < 200 || res.statusCode >= 300) {
      // Storage refused (for example an expired URL): worth another attempt with a new one.
      throw ApiException(
        503,
        'Upload failed (${res.statusCode})',
        code: 'upload_failed',
      );
    }
    final message = await _api.confirmVoiceNote(presign.mediaId, clientId);
    return MediaRef(presign.mediaId, message);
  }

  Future<void> _put(PresignedPut target, List<int> body) async {
    final res =
        await _client.put(target.url, headers: target.headers, body: body);
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw ApiException(
        503,
        'Upload failed (${res.statusCode})',
        code: 'upload_failed',
      );
    }
  }

  /// Video: presign both objects, `PUT` the clip and its poster, confirm (T-MOB-67).
  Future<MediaRef> _uploadVideo(
    File file,
    File? thumb,
    int durationMs, {
    required String conversationId,
    required String clientId,
  }) async {
    if (thumb == null || !thumb.existsSync()) {
      throw ApiException(400, 'poster missing', code: 'media_missing');
    }
    final bytes = await file.readAsBytes();
    final thumbBytes = await thumb.readAsBytes();
    final presign = await _api.presignVideoMessage(conversationId, {
      'clientId': clientId,
      'durationMs': durationMs,
      'bytes': bytes.length,
      'mime': videoMime,
      'thumbBytes': thumbBytes.length,
    });
    await _put(presign.video, bytes);
    await _put(presign.thumb, thumbBytes);
    final message = await _api.confirmVideoMessage(presign.mediaId, clientId);
    return MediaRef(presign.mediaId, message);
  }
}

/// Test double: records calls, can fail the next ones.
class FakeMediaUploader implements MediaUploader {
  FakeMediaUploader({this.failures = 0});

  /// Number of upcoming calls that throw a retryable error.
  int failures;
  final List<String> calls = [];

  /// Posters uploaded with videos: `clientId` → poster size in bytes.
  final Map<String, int> thumbs = {};

  @override
  Future<MediaRef> upload(
    MediaKind kind,
    File file,
    int durationMs, {
    required String conversationId,
    required String clientId,
    File? thumb,
  }) async {
    calls.add('upload $conversationId $clientId');
    if (failures > 0) {
      failures--;
      throw ApiException(503, 'down');
    }
    if (kind == MediaKind.video) thumbs[clientId] = thumb?.lengthSync() ?? 0;
    return MediaRef(
      'media-$clientId',
      Message(
        id: 'srv-$clientId',
        conversationId: conversationId,
        clientId: clientId,
        senderId: 'u-me',
        kind: kind.name,
        mediaId: 'media-$clientId',
        durationMs: durationMs,
        createdAt: DateTime.now().toUtc().toIso8601String(),
      ),
    );
  }
}
