import 'dart:io';

import 'package:http/http.dart' as http;

import '../../../data/api/api_exception.dart';
import '../../../data/api/comms_api.dart';
import '../../../domain/models/api/comms.dart';

enum MediaKind { voice }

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

/// Uploads a recording: presign, `PUT` to storage, confirm (SRS §8.3). [clientId] is the
/// outbox row's id, so a retry never makes a second message. Each call asks for a **fresh**
/// presigned URL.
abstract class MediaUploader {
  Future<MediaRef> upload(
    MediaKind kind,
    File file,
    int durationMs, {
    required String conversationId,
    required String clientId,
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
  }) async {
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
}

/// Test double: records calls, can fail the next ones.
class FakeMediaUploader implements MediaUploader {
  FakeMediaUploader({this.failures = 0});

  /// Number of upcoming calls that throw a retryable error.
  int failures;
  final List<String> calls = [];

  @override
  Future<MediaRef> upload(
    MediaKind kind,
    File file,
    int durationMs, {
    required String conversationId,
    required String clientId,
  }) async {
    calls.add('upload $conversationId $clientId');
    if (failures > 0) {
      failures--;
      throw ApiException(503, 'down');
    }
    return MediaRef(
      'media-$clientId',
      Message(
        id: 'srv-$clientId',
        conversationId: conversationId,
        clientId: clientId,
        senderId: 'u-me',
        kind: 'voice',
        mediaId: 'media-$clientId',
        durationMs: durationMs,
        createdAt: DateTime.now().toUtc().toIso8601String(),
      ),
    );
  }
}
