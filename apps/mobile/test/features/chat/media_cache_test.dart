import 'dart:io';

import 'package:amar_poribar/data/api/api_transport.dart';
import 'package:amar_poribar/data/api/comms_api.dart';
import 'package:amar_poribar/data/database/database.dart';
import 'package:amar_poribar/data/database/local_store.dart';
import 'package:amar_poribar/domain/models/api/comms.dart' show MediaDownload;
import 'package:amar_poribar/features/chat/data/media_cache.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  late AppDatabase db;
  late Directory directory;
  late DateTime now;

  setUp(() async {
    db = AppDatabase.memory();
    directory = await Directory.systemTemp.createTemp('amar-media-test-');
    now = DateTime.utc(2026);
  });

  tearDown(() async {
    await db.close();
    await directory.delete(recursive: true);
  });

  MediaDownload signed(String mediaId, {int version = 1}) => MediaDownload(
        url: Uri.https('storage.invalid', '/$mediaId', {'v': '$version'}),
        expiresAt: now.add(const Duration(minutes: 5)),
        contentType: 'audio/mp4',
      );

  MediaCache cache({
    required MediaUrlSource resolve,
    required http.Client client,
    int maxBytes = 6,
  }) {
    addTearDown(client.close);
    return MediaCache(
      db: db,
      resolve: resolve,
      client: client,
      maxBytes: maxBytes,
      directory: () async => directory,
      now: () => now,
    );
  }

  test('evicts the least recently used file and its index entry', () async {
    final media = cache(
      resolve: (id) async => signed(id),
      client: MockClient((_) async => http.Response('abc', 200)),
    );
    final first = await media.fetch('first');
    now = now.add(const Duration(seconds: 1));
    final second = await media.fetch('second');
    now = now.add(const Duration(seconds: 1));
    expect(await media.cached('first'), isNotNull);
    now = now.add(const Duration(seconds: 1));
    final third = await media.fetch('third');

    expect(await first.exists(), isTrue);
    expect(await second.exists(), isFalse);
    expect(await media.cached('second'), isNull);
    expect(await third.exists(), isTrue);
    expect(await db.select(db.mediaCache).get(), hasLength(2));
  });

  test('refreshes a rejected signed URL and reuses downloaded bytes', () async {
    var resolved = 0;
    final requestedVersions = <String?>[];
    final media = cache(
      resolve: (id) async => signed(id, version: ++resolved),
      client: MockClient((request) async {
        final version = request.url.queryParameters['v'];
        requestedVersions.add(version);
        return version == '1'
            ? http.Response('expired', 403)
            : http.Response('abc', 200);
      }),
    );
    final results =
        await Future.wait([media.fetch('clip'), media.fetch('clip')]);

    expect(results.first.path, endsWith('.m4a'));
    expect(results.last.path, results.first.path);
    expect(await results.first.readAsString(), 'abc');
    expect((await media.fetch('clip')).path, results.first.path);
    expect(requestedVersions, ['1', '2']);
  });

  test('does not keep a file that exceeds the cache capacity', () async {
    final media = cache(
      resolve: (id) async => signed(id),
      client: MockClient((_) async => http.Response('too large', 200)),
    );
    await expectLater(media.fetch('clip'), throwsA(isA<FileSystemException>()));

    expect(await media.cached('clip'), isNull);
    expect(await directory.list().toList(), isEmpty);
  });

  test('authenticates with the API before downloading from storage', () async {
    final apiClient = MockClient((request) async {
      expect(request.url.path, '/v1/media/clip');
      expect(request.headers['authorization'], 'Bearer test-token');
      return http.Response(
        '{"url":"https://storage.invalid/clip?v=1",'
        '"expiresAt":"2026-01-01T00:05:00Z","contentType":"audio/mp4"}',
        200,
      );
    });
    addTearDown(apiClient.close);
    final api = CommsApi(
      ApiTransport(apiClient, 'https://api.invalid', token: 'test-token'),
    );
    final media = cache(
      resolve: api.mediaDownload,
      client: MockClient((request) async {
        expect(request.url.host, 'storage.invalid');
        expect(request.headers['authorization'], isNull);
        return http.Response('abc', 200);
      }),
    );

    expect(await (await media.fetch('clip')).readAsString(), 'abc');
  });

  test('clearing the local store removes downloaded media', () async {
    final store = await LocalStore.open(db);
    final media = cache(
      resolve: (id) async => signed(id),
      client: MockClient((_) async => http.Response('abc', 200)),
    );
    final file = await media.fetch('clip');

    await store.wipeLocalData();

    expect(await file.exists(), isFalse);
    expect(await media.cached('clip'), isNull);
  });
}
