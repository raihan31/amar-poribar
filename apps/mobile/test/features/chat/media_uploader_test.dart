import 'dart:convert';
import 'dart:io';

import 'package:amar_poribar/data/api/api_exception.dart';
import 'package:amar_poribar/data/api/api_transport.dart';
import 'package:amar_poribar/data/api/comms_api.dart';
import 'package:amar_poribar/features/chat/data/media_uploader.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

/// Records the order of presign, PUT and confirm; the first [putFailures] PUTs fail.
class _Rig {
  _Rig({this.putFailures = 0}) {
    final api = CommsApi(_Transport(this));
    uploader = HttpMediaUploader(
      api,
      MockClient((req) async {
        log.add('PUT ${req.url.path} ${req.bodyBytes.length}');
        headers.add(req.headers['x-test'] ?? '');
        if (putFailures > 0) {
          putFailures--;
          return http.Response('', 403);
        }
        return http.Response('', 200);
      }),
    );
  }

  int putFailures;
  final List<String> log = [];
  final List<String> headers = [];
  final List<Map<String, dynamic>> presignBodies = [];
  late final HttpMediaUploader uploader;
  int _n = 0;
}

class _Transport extends ApiTransport {
  _Transport(this.rig)
      : super(MockClient((_) async => http.Response('', 500)), 'http://x');

  final _Rig rig;

  @override
  Future<dynamic> send(String method, String path, {Object? body}) async {
    if (path == '/v1/conversations/c1/voice-notes') {
      final n = ++rig._n;
      rig.presignBodies.add(body! as Map<String, dynamic>);
      rig.log.add('presign $n');
      return {
        'mediaId': 'media-$n',
        'upload': {
          'url': 'http://storage/put-$n',
          'method': 'PUT',
          'headers': {'x-test': 'h$n'},
          'expiresAt': '2026-11-09T04:10:00.000Z',
        },
      };
    }
    final m = RegExp(r'^/v1/voice-notes/([^/]+)/confirm$').firstMatch(path);
    if (m != null) {
      rig.log.add('confirm ${m[1]}');
      return {
        'id': 'm-1',
        'conversationId': 'c1',
        'clientId': (body! as Map)['clientId'],
        'senderId': 'u1',
        'kind': 'voice',
        'mediaId': m[1],
        'durationMs': 12000,
        'createdAt': '2026-11-09T04:00:00.000Z',
        'meta': <String, dynamic>{},
        'receipts': <Object>[],
      };
    }
    throw StateError('unexpected $method $path');
  }
}

File _file(int bytes) {
  final f = File('${Directory.systemTemp.createTempSync('up').path}/a.m4a')
    ..writeAsBytesSync(utf8.encode('x' * bytes));
  addTearDown(() => f.parent.deleteSync(recursive: true));
  return f;
}

void main() {
  test('presign, then PUT, then confirm, in that order', () async {
    final rig = _Rig();
    final ref = await rig.uploader.upload(
      MediaKind.voice,
      _file(1234),
      12000,
      conversationId: 'c1',
      clientId: 'k1',
    );
    expect(rig.log, ['presign 1', 'PUT /put-1 1234', 'confirm media-1']);
    expect(rig.headers, ['h1']);
    expect(rig.presignBodies.single, {
      'clientId': 'k1',
      'durationMs': 12000,
      'bytes': 1234,
      'mime': 'audio/mp4',
    });
    expect(ref.mediaId, 'media-1');
    expect(ref.message.kind, 'voice');
    expect(ref.message.clientId, 'k1');
  });

  test('a failed PUT is retryable and the retry presigns again', () async {
    final rig = _Rig(putFailures: 1);
    final file = _file(500);
    await expectLater(
      rig.uploader.upload(
        MediaKind.voice,
        file,
        1000,
        conversationId: 'c1',
        clientId: 'k1',
      ),
      throwsA(
        isA<ApiException>().having((e) => e.status, 'status', 503),
      ),
    );
    expect(rig.log, ['presign 1', 'PUT /put-1 500']); // no confirm

    await rig.uploader.upload(
      MediaKind.voice,
      file,
      1000,
      conversationId: 'c1',
      clientId: 'k1',
    );
    expect(rig.log.sublist(2), [
      'presign 2', // a fresh URL, never the first one
      'PUT /put-2 500',
      'confirm media-2',
    ]);
    expect(rig.headers, ['h1', 'h2']);
  });
}
