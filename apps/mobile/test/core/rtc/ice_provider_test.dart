import 'dart:async';

import 'package:amar_poribar/core/rtc/ice_provider.dart';
import 'package:amar_poribar/domain/models/api/comms.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/fake_call_engine.dart';

void main() {
  final t0 = DateTime.utc(2026, 1, 1, 12);

  test('parses the GET /v1/rtc/ice contract', () {
    final s = IceServers.fromJson({
      'ttlSeconds': 3600,
      'iceServers': [
        {
          'urls': ['stun:turn.test:3478'],
        },
        {
          'urls': ['turn:turn.test:3478', 'turns:turn.test:5349'],
          'username': '1767000000:u1',
          'credential': 'abc=',
        },
      ],
    });
    expect(s.ttlSeconds, 3600);
    expect(s.iceServers[1].username, '1767000000:u1');
  });

  test('caches until 5 minutes before expiry', () async {
    var now = t0;
    var fetches = 0;
    final turn = FakeTurnServer();
    final p = IceProvider(
      fetch: () async {
        fetches++;
        return turn.issue('u1');
      },
      clock: () => now,
    );
    final first = await p.servers();
    expect(first, hasLength(2));
    now = t0.add(const Duration(minutes: 54, seconds: 59));
    expect(await p.servers(), same(first));
    expect(fetches, 1);
    now = t0.add(const Duration(minutes: 55));
    final second = await p.servers();
    expect(fetches, 2);
    expect(second[1].credential, isNot(first[1].credential));
  });

  test('concurrent requests share one fetch', () async {
    var fetches = 0;
    final gate = Completer<void>();
    final turn = FakeTurnServer();
    final p = IceProvider(
      fetch: () async {
        fetches++;
        await gate.future;
        return turn.issue('u1');
      },
    );
    final a = p.servers();
    final b = p.servers();
    gate.complete();
    expect(await a, await b);
    expect(fetches, 1);
  });

  test('invalidate forces a new fetch', () async {
    var fetches = 0;
    final turn = FakeTurnServer();
    final p = IceProvider(
      fetch: () async {
        fetches++;
        return turn.issue('u1');
      },
    );
    await p.servers();
    p.invalidate();
    await p.servers();
    expect(fetches, 2);
  });

  group('fails closed', () {
    test('when the request fails', () async {
      final p = IceProvider(fetch: () async => throw Exception('503'));
      await expectLater(p.servers(), throwsA(isA<IceUnavailable>()));
    });

    test('when the list is empty', () async {
      final p = IceProvider(
        fetch: () async => const IceServers(iceServers: [], ttlSeconds: 3600),
      );
      await expectLater(p.servers(), throwsA(isA<IceUnavailable>()));
    });

    test('with STUN only (no public STUN fallback)', () async {
      final p = IceProvider(
        fetch: () async => const IceServers(
          ttlSeconds: 3600,
          iceServers: [
            IceServer(urls: ['stun:stun.l.google.com:19302']),
          ],
        ),
      );
      await expectLater(p.servers(), throwsA(isA<IceUnavailable>()));
    });

    test('when TURN has no credential', () async {
      final p = IceProvider(
        fetch: () async => const IceServers(
          ttlSeconds: 3600,
          iceServers: [
            IceServer(urls: ['turn:turn.test:3478'], username: '1:u1'),
          ],
        ),
      );
      await expectLater(p.servers(), throwsA(isA<IceUnavailable>()));
    });

    test('an error is not cached', () async {
      var fail = true;
      final turn = FakeTurnServer();
      final p = IceProvider(
        fetch: () async {
          if (fail) throw Exception('offline');
          return turn.issue('u1');
        },
      );
      await expectLater(p.servers(), throwsA(isA<IceUnavailable>()));
      fail = false;
      expect(await p.servers(), hasLength(2));
    });
  });

  test('drops URLs that are not stun:, turn: or turns:', () async {
    final p = IceProvider(
      fetch: () async => const IceServers(
        ttlSeconds: 3600,
        iceServers: [
          IceServer(
            urls: ['http://evil.test', 'turn:turn.test:3478'],
            username: '1:u1',
            credential: 'c',
          ),
        ],
      ),
    );
    final s = await p.servers();
    expect(s.single.urls, ['turn:turn.test:3478']);
  });
}
