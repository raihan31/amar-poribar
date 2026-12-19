import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:amar_poribar/core/permissions/permission_gate.dart';
import 'package:amar_poribar/core/video/video_compressor.dart';
import 'package:amar_poribar/core/video/video_recorder.dart';
import 'package:amar_poribar/data/api/api_exception.dart';
import 'package:amar_poribar/data/api/api_transport.dart';
import 'package:amar_poribar/data/api/comms_api.dart';
import 'package:amar_poribar/data/database/database.dart';
import 'package:amar_poribar/data/realtime/frames.dart';
import 'package:amar_poribar/features/chat/data/fake_chat_repository.dart';
import 'package:amar_poribar/features/chat/data/local_chat_repository.dart';
import 'package:amar_poribar/features/chat/data/media_uploader.dart';
import 'package:amar_poribar/features/chat/state/chat_providers.dart';
import 'package:amar_poribar/features/chat/ui/video_message_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import '../../helpers/pump_app.dart';

const _group = FakeChatRepository.groupId;

class _AllowGate extends PermissionGate {
  @override
  Future<PermissionResult> ensure(
    PermissionKind kind,
    BuildContext context,
  ) async =>
      PermissionResult.granted;
}

class _Rig {
  _Rig({
    List<int> sizes = const [1000000, 500000],
    int durationMs = 12000,
  })  : dir = Directory.systemTemp.createTempSync('video-test'),
        repo = FakeChatRepository() {
    recorder = FakeVideoRecorder()..path = '${dir.path}/raw.mp4';
    File(recorder.path).writeAsBytesSync([1, 2, 3]);
    platform = FakeVideoCompressPlatform(sizes: sizes, durationMs: durationMs);
  }

  final Directory dir;
  final FakeChatRepository repo;
  late final FakeVideoRecorder recorder;
  late final FakeVideoCompressPlatform platform;

  Future<void> pump(WidgetTester t) async {
    addTearDown(() => dir.deleteSync(recursive: true));
    await pumpApp(
      t,
      const VideoMessageScreen(conversationId: _group),
      overrides: [
        videoRecorderFactoryProvider.overrideWithValue(() => recorder),
        videoCompressorProvider.overrideWithValue(VideoCompressor(platform)),
        chatRepositoryProvider.overrideWithValue(repo),
        permissionGateProvider.overrideWithValue(_AllowGate()),
      ],
    );
    await t.pump();
    await t.pump();
  }

  Future<void> recordAndStop(WidgetTester t, {int seconds = 3}) async {
    await t.tap(find.byKey(const ValueKey('video-record')));
    await t.pump();
    await t.pump(Duration(seconds: seconds));
    await t.tap(find.byKey(const ValueKey('video-stop')));
    await t.pump();
    await t.pump();
  }
}

class _Offline extends ApiTransport {
  _Offline()
      : super(MockClient((_) async => http.Response('', 500)), 'http://x');
}

/// Presign and confirm for videos; logs every call in order.
class _VideoTransport extends ApiTransport {
  _VideoTransport(this.log)
      : super(MockClient((_) async => http.Response('', 500)), 'http://x');
  final List<String> log;
  Map<String, dynamic>? presignBody;

  @override
  Future<dynamic> send(String method, String path, {Object? body}) async {
    if (path == '/v1/conversations/c1/video-messages') {
      presignBody = body! as Map<String, dynamic>;
      log.add('presign');
      return {
        'mediaId': 'media-1',
        'uploads': {
          'video': {'url': 'http://storage/video', 'method': 'PUT'},
          'video_thumb': {'url': 'http://storage/thumb', 'method': 'PUT'},
        },
      };
    }
    if (path == '/v1/video-messages/media-1/confirm') {
      log.add('confirm');
      return {
        'id': 'm-1',
        'conversationId': 'c1',
        'clientId': (body! as Map)['clientId'],
        'senderId': 'u1',
        'kind': 'video',
        'mediaId': 'media-1',
        'durationMs': 12000,
        'createdAt': '2026-11-09T04:00:00.000Z',
        'meta': <String, dynamic>{},
        'receipts': <Object>[],
      };
    }
    throw StateError('unexpected $method $path');
  }
}

void main() {
  group('screen', () {
    testWidgets('records with a visible countdown, stops at 30 s by itself',
        (t) async {
      final rig = _Rig();
      await rig.pump(t);
      expect(rig.recorder.calls, ['prepare']);
      expect(find.byKey(const ValueKey('fake-camera')), findsOneWidget);
      await t.tap(find.byKey(const ValueKey('video-record')));
      await t.pump();
      await t.pump(const Duration(seconds: 5));
      expect(find.text('০:২৫'), findsOneWidget);
      expect(find.text('আর ২৫ সেকেন্ড'), findsOneWidget);
      await t.pump(const Duration(seconds: 25));
      await t.pump();
      await t.pump();
      expect(rig.recorder.calls, ['prepare', 'start', 'stop']);
      expect(find.byKey(const ValueKey('video-send')), findsOneWidget);
    });

    testWidgets('record, review, send queues clip and poster', (t) async {
      final rig = _Rig();
      await rig.pump(t);
      await rig.recordAndStop(t);
      expect(find.byKey(const ValueKey('video-thumb')), findsOneWidget);
      expect(find.text('০:১২'), findsOneWidget);
      expect(File('${rig.dir.path}/raw.mp4').existsSync(), isFalse);
      await t.tap(find.byKey(const ValueKey('video-send')));
      await t.pump();
      expect(rig.repo.calls, ['sendVideo $_group']);
    });

    testWidgets('a clip over 8 MB after both passes is refused before upload',
        (t) async {
      final rig = _Rig(sizes: [9000000, 8500000]);
      await rig.pump(t);
      await rig.recordAndStop(t);
      expect(find.text('ভিডিও অনেক বড় হয়ে গেছে'), findsOneWidget);
      expect(find.byKey(const ValueKey('video-send')), findsNothing);
      expect(rig.repo.calls, isEmpty);
    });

    testWidgets('a clip longer than 30 s is refused before upload', (t) async {
      final rig = _Rig(durationMs: 33000);
      await rig.pump(t);
      await rig.recordAndStop(t);
      expect(find.text('ভিডিও অনেক বড় হয়ে গেছে'), findsOneWidget);
      expect(rig.repo.calls, isEmpty);
    });

    testWidgets('discard sends nothing', (t) async {
      final rig = _Rig();
      await rig.pump(t);
      await rig.recordAndStop(t);
      await t.tap(find.byKey(const ValueKey('video-discard')));
      await t.pump();
      expect(rig.repo.calls, isEmpty);
    });
  });

  group('upload', () {
    late Directory dir;
    late File video;
    late File thumb;
    setUp(() {
      dir = Directory.systemTemp.createTempSync('video-up');
      video = File('${dir.path}/v.mp4')
        ..writeAsBytesSync(utf8.encode('v' * 1234));
      thumb = File('${dir.path}/v.mp4.thumb.jpg')
        ..writeAsBytesSync(utf8.encode('t' * 321));
    });
    tearDown(() => dir.deleteSync(recursive: true));

    test('presign, PUT video, PUT thumbnail, confirm', () async {
      final log = <String>[];
      final transport = _VideoTransport(log);
      final uploader = HttpMediaUploader(
        CommsApi(transport),
        MockClient((req) async {
          log.add('PUT ${req.url.path} ${req.bodyBytes.length}');
          return http.Response('', 200);
        }),
      );
      final ref = await uploader.upload(
        MediaKind.video,
        video,
        12000,
        conversationId: 'c1',
        clientId: 'k1',
        thumb: thumb,
      );
      expect(log, ['presign', 'PUT /video 1234', 'PUT /thumb 321', 'confirm']);
      expect(transport.presignBody, {
        'clientId': 'k1',
        'durationMs': 12000,
        'bytes': 1234,
        'mime': 'video/mp4',
        'thumbBytes': 321,
      });
      expect(ref.message.kind, 'video');
    });

    test('a missing poster is refused for good', () async {
      thumb.deleteSync();
      final uploader = HttpMediaUploader(
        CommsApi(_VideoTransport([])),
        MockClient((_) async => http.Response('', 200)),
      );
      await expectLater(
        uploader.upload(
          MediaKind.video,
          video,
          12000,
          conversationId: 'c1',
          clientId: 'k1',
          thumb: thumb,
        ),
        throwsA(isA<ApiException>().having((e) => e.status, 'status', 400)),
      );
    });
  });

  group('outbox', () {
    late AppDatabase db;
    late FakeMediaUploader uploader;
    late StreamController<RealtimeEvent> events;
    late LocalChatRepository repo;
    late Directory dir;
    var n = 0;

    setUp(() async {
      n = 0;
      db = AppDatabase.memory();
      uploader = FakeMediaUploader(failures: 1);
      events = StreamController<RealtimeEvent>.broadcast(sync: true);
      dir = Directory.systemTemp.createTempSync('video-outbox');
      var tick = DateTime.utc(2026, 11, 9, 12);
      repo = LocalChatRepository(
        db,
        CommsApi(_Offline()),
        events: events.stream,
        myUserId: () async => 'u-me',
        familyId: 'f1',
        newId: () => 'client-${++n}',
        clock: () => tick = tick.add(const Duration(seconds: 1)),
        retryTimer: (d, run) => Timer(const Duration(days: 1), run),
        uploader: uploader,
      );
      await db.into(db.conversations).insert(
            ConversationsCompanion.insert(
              id: 'c1',
              familyId: 'f1',
              kind: 'group',
              title: 'সবাই',
            ),
          );
    });

    tearDown(() async {
      repo.dispose();
      await events.close();
      await db.close();
      dir.deleteSync(recursive: true);
    });

    test('video and voice go out in the order they were queued, poster too',
        () async {
      final voice = File('${dir.path}/n.m4a')..writeAsBytesSync([1]);
      final video = File('${dir.path}/v.mp4')..writeAsBytesSync([1, 2]);
      final thumb = File(videoThumbPath(video.path))
        ..writeAsBytesSync([1, 2, 3, 4]);
      await repo.sendVoice('c1', voice, 5000);
      await repo.sendVideo('c1', video, thumb, 12000);
      await repo.outboxIdle;

      expect(uploader.calls, [
        'upload c1 client-1', // failed, voice stays first
        'upload c1 client-1',
        'upload c1 client-2',
      ]);
      expect(uploader.thumbs, {'client-2': 4});
      expect(await db.select(db.outboxMessages).get(), isEmpty);
      expect(video.existsSync(), isFalse);
      expect(thumb.existsSync(), isFalse);
    });
  });
}
