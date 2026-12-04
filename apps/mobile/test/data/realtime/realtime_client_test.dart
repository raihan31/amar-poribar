import 'dart:async';
import 'dart:math';

import 'package:amar_poribar/data/realtime/catch_up.dart';
import 'package:amar_poribar/data/realtime/realtime_client.dart';
import 'package:fake_async/fake_async.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/fake_realtime_server.dart';

/// `nextDouble` close to 1, so backoff delays are exactly 1 s, 2 s, 4 s …
class _MaxJitter implements Random {
  @override
  double nextDouble() => 0.999999;
  @override
  int nextInt(int max) => 0;
  @override
  bool nextBool() => false;
}

class _CountingCatchUp implements CatchUp {
  int calls = 0;
  @override
  Future<void> catchUp() async => calls++;
}

class _Harness {
  _Harness({
    FakeRealtimeServer? server,
    String? Function(String rejected)? onRefresh,
    List<CatchUp> catchUps = const [],
  }) : server = server ?? FakeRealtimeServer() {
    client = RealtimeClient(
      connector: this.server.connect,
      accessToken: () async => access,
      refreshToken: (rejected) async {
        refreshCalls.add(rejected);
        final next = onRefresh?.call(rejected);
        if (next != null) access = next;
        return next;
      },
      deviceId: () async => 'dev-1',
      familyId: 'fam-1',
      catchUps: catchUps,
      random: _MaxJitter(),
    );
    client.events.listen(events.add);
    client.status.listen(statuses.add);
  }

  final FakeRealtimeServer server;
  String? access = 'tok-1';
  late final RealtimeClient client;
  final refreshCalls = <String>[];
  final events = <RealtimeEvent>[];
  final statuses = <RealtimeStatus>[];
}

void main() {
  test('auth frame is sent first with token, device and family', () {
    fakeAsync((async) {
      final h = _Harness();
      h.client.connect();
      async.flushMicrotasks();

      expect(h.server.frames, isNotEmpty);
      final auth = h.server.frames.first;
      expect(auth['t'], 'auth');
      expect(auth['token'], 'tok-1');
      expect(auth['deviceId'], 'dev-1');
      expect(auth['familyId'], 'fam-1');
      expect(auth['id'], isA<String>());
      expect(h.client.currentStatus, RealtimeStatus.online);
      expect(h.statuses, [RealtimeStatus.connecting, RealtimeStatus.online]);
      h.client.dispose();
      async.flushMicrotasks();
    });
  });

  test('ack resolves a send; the frame carries a UUIDv4 id', () {
    fakeAsync((async) {
      final h = _Harness();
      h.client.connect();
      async.flushMicrotasks();

      var done = false;
      h.client.send(ClientFrame.msgRead('c1', 'm9')).then((_) => done = true);
      async.flushMicrotasks();

      expect(done, isTrue);
      final f = h.server.framesOfType('msg.read').single;
      expect(f['conversationId'], 'c1');
      expect(f['upTo'], 'm9');
      expect(
        f['id'],
        matches(
          RegExp(
            r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
          ),
        ),
      );
      h.client.dispose();
      async.flushMicrotasks();
    });
  });

  test('no ack within the timeout throws AckTimeout', () {
    fakeAsync((async) {
      final h = _Harness(server: FakeRealtimeServer(autoAck: false));
      h.client.connect();
      async.flushMicrotasks();

      Object? error;
      h.client
          .send(ClientFrame.presenceHide())
          .catchError((Object e) => error = e);
      async.elapse(const Duration(milliseconds: 9999));
      expect(error, isNull);
      async.elapse(const Duration(milliseconds: 1));
      expect(error, isA<AckTimeout>());
      h.client.dispose();
      async.flushMicrotasks();
    });
  });

  test('err for the frame throws RealtimeError with the code', () {
    fakeAsync((async) {
      final h = _Harness(server: FakeRealtimeServer(autoAck: false));
      h.client.connect();
      async.flushMicrotasks();

      Object? error;
      h.client
          .send(ClientFrame.msgRead('c1', 'm1'))
          .catchError((Object e) => error = e);
      async.flushMicrotasks();
      final id = h.server.framesOfType('msg.read').single['id'] as String;
      h.server.err(id, 'forbidden');
      async.flushMicrotasks();

      expect(error, isA<RealtimeError>());
      expect((error! as RealtimeError).code, 'forbidden');
      h.client.dispose();
      async.flushMicrotasks();
    });
  });

  test('send while offline throws RealtimeError(offline)', () {
    fakeAsync((async) {
      final h = _Harness();
      Object? error;
      h.client.send(ClientFrame.typing('c1')).catchError((Object e) {
        error = e;
      });
      async.flushMicrotasks();
      expect((error! as RealtimeError).code, 'offline');
    });
  });

  test('unknown frame type is ignored; known ones become events', () {
    fakeAsync((async) {
      final h = _Harness();
      h.client.connect();
      async.flushMicrotasks();

      h.server.serverSend({'t': 'something.new', 'x': 1});
      h.server.serverSend({'t': 'presence', 'userId': 'u2', 'online': true});
      h.server.serverSend({'t': 'typing'}); // malformed: no conversationId
      async.flushMicrotasks();

      final visible = h.events.where((e) => e is! AckEvent).toList();
      expect(visible, hasLength(1));
      final p = visible.single as PresenceEvent;
      expect(p.userId, 'u2');
      expect(p.online, isTrue);
      expect(h.client.currentStatus, RealtimeStatus.online);
      h.client.dispose();
      async.flushMicrotasks();
    });
  });

  test('heartbeat ping is sent every 25 s', () {
    fakeAsync((async) {
      final h = _Harness();
      h.client.connect();
      async.flushMicrotasks();

      async.elapse(const Duration(seconds: 24));
      expect(h.server.framesOfType('ping'), isEmpty);
      async.elapse(const Duration(seconds: 1));
      expect(h.server.framesOfType('ping'), hasLength(1));
      async.elapse(const Duration(seconds: 25));
      expect(h.server.framesOfType('ping'), hasLength(2));
      async.elapse(const Duration(seconds: 50));
      expect(h.server.framesOfType('ping'), hasLength(4));
      // pongs arrive, so the same socket stays up
      expect(h.server.connectCount, 1);
      expect(h.server.framesOfType('ping').first.containsKey('token'), isFalse);
      h.client.dispose();
      async.flushMicrotasks();
    });
  });

  test('no pong within 10 s: socket is dead and reconnects', () {
    fakeAsync((async) {
      final h = _Harness(server: FakeRealtimeServer(autoPong: false));
      h.client.connect();
      async.flushMicrotasks();

      async.elapse(const Duration(seconds: 25)); // ping
      async.elapse(const Duration(milliseconds: 9999));
      expect(h.client.currentStatus, RealtimeStatus.online);
      async.elapse(const Duration(milliseconds: 1)); // 10 s without pong
      expect(h.client.currentStatus, RealtimeStatus.offline);
      expect(h.server.hasClient, isFalse);
      async.elapse(const Duration(seconds: 1)); // first retry after 1 s
      expect(h.server.connectCount, 2);
      expect(h.client.currentStatus, RealtimeStatus.online);
      expect(h.server.framesOfType('auth'), hasLength(2));
      h.client.dispose();
      async.flushMicrotasks();
    });
  });

  test('dropped socket reconnects with growing delays 1, 2, 4 s', () {
    fakeAsync((async) {
      final h = _Harness();
      h.client.connect();
      async.flushMicrotasks();
      expect(h.server.connectCount, 1);

      h.server.refuse = true;
      h.server.dropAll();
      async.flushMicrotasks();
      expect(h.client.currentStatus, RealtimeStatus.offline);

      async.elapse(const Duration(milliseconds: 999));
      expect(h.server.connectCount, 1);
      async.elapse(const Duration(milliseconds: 1)); // t = 1 s
      expect(h.server.connectCount, 2);

      async.elapse(const Duration(milliseconds: 1999));
      expect(h.server.connectCount, 2);
      async.elapse(const Duration(milliseconds: 1)); // t = 3 s
      expect(h.server.connectCount, 3);

      h.server.refuse = false;
      async.elapse(const Duration(milliseconds: 3999));
      expect(h.server.connectCount, 3);
      async.elapse(const Duration(milliseconds: 1)); // t = 7 s
      expect(h.server.connectCount, 4);
      expect(h.client.currentStatus, RealtimeStatus.online);
      h.client.dispose();
      async.flushMicrotasks();
    });
  });

  test('jittered delays stay within half to full of 1, 2, 4 s', () {
    fakeAsync((async) {
      final server = FakeRealtimeServer();
      final client = RealtimeClient(
        connector: server.connect,
        accessToken: () async => 't',
        refreshToken: (_) async => null,
        deviceId: () async => 'd',
        random: Random(7),
      );
      client.connect();
      async.flushMicrotasks();
      server.refuse = true;
      server.dropAll();
      async.flushMicrotasks();

      var elapsed = Duration.zero;
      for (final base in [1000, 2000, 4000]) {
        final before = server.connectCount;
        var waited = 0;
        while (server.connectCount == before) {
          async.elapse(const Duration(milliseconds: 10));
          waited += 10;
          expect(waited, lessThanOrEqualTo(base + 10));
        }
        expect(waited, greaterThanOrEqualTo(base ~/ 2));
        elapsed += Duration(milliseconds: waited);
      }
      expect(elapsed, lessThan(const Duration(seconds: 8)));
      client.dispose();
      async.flushMicrotasks();
    });
  });

  test('attempts reset after 30 s online', () {
    fakeAsync((async) {
      final h = _Harness();
      h.client.connect();
      async.flushMicrotasks();
      h.server.refuse = true;
      h.server.dropAll();
      async.elapse(const Duration(seconds: 1)); // refused
      async.elapse(const Duration(seconds: 2)); // refused
      h.server.refuse = false;
      async.elapse(const Duration(seconds: 4)); // online again
      expect(h.client.attempt, 3);
      async.elapse(const Duration(seconds: 30));
      expect(h.client.attempt, 0);

      final before = h.server.connectCount;
      h.server.dropAll();
      async.elapse(const Duration(seconds: 1)); // back to the 1 s delay
      expect(h.server.connectCount, before + 1);
      h.client.dispose();
      async.flushMicrotasks();
    });
  });

  test('catchUp is called once per (re)connect', () {
    fakeAsync((async) {
      final a = _CountingCatchUp();
      final b = _CountingCatchUp();
      final h = _Harness(catchUps: [a]);
      h.client.registerCatchUp(b);
      h.client.connect();
      async.flushMicrotasks();
      expect(a.calls, 1);
      expect(b.calls, 1);

      async.elapse(const Duration(seconds: 100)); // heartbeats only
      expect(a.calls, 1);

      h.server.dropAll();
      async.elapse(const Duration(seconds: 1));
      expect(h.server.connectCount, 2);
      expect(a.calls, 2);
      expect(b.calls, 2);

      h.client.unregisterCatchUp(b);
      h.server.dropAll();
      async.elapse(const Duration(seconds: 2));
      expect(a.calls, 3);
      expect(b.calls, 2);
      h.client.dispose();
      async.flushMicrotasks();
    });
  });

  test('a failing catchUp does not break the connection', () {
    fakeAsync((async) {
      final ok = _CountingCatchUp();
      final h = _Harness(
        catchUps: [CatchUpFn(() async => throw StateError('offline')), ok],
      );
      h.client.connect();
      async.flushMicrotasks();
      expect(ok.calls, 1);
      expect(h.client.currentStatus, RealtimeStatus.online);
      h.client.dispose();
      async.flushMicrotasks();
    });
  });

  test('family switch re-auths on the same socket', () {
    fakeAsync((async) {
      final h = _Harness();
      h.client.connect();
      async.flushMicrotasks();

      h.client.switchFamily('fam-2');
      async.flushMicrotasks();

      final auths = h.server.framesOfType('auth');
      expect(auths, hasLength(2));
      expect(auths.last['familyId'], 'fam-2');
      expect(auths.last['token'], 'tok-1');
      expect(h.server.connectCount, 1);

      // A later reconnect keeps the new family.
      h.server.dropAll();
      async.elapse(const Duration(seconds: 1));
      expect(h.server.framesOfType('auth').last['familyId'], 'fam-2');
      h.client.dispose();
      async.flushMicrotasks();
    });
  });

  test('switching family while offline only changes the next auth', () {
    fakeAsync((async) {
      final h = _Harness();
      h.client.switchFamily('fam-3');
      async.flushMicrotasks();
      expect(h.server.frames, isEmpty);
      h.client.connect();
      async.flushMicrotasks();
      expect(h.server.framesOfType('auth').single['familyId'], 'fam-3');
      h.client.dispose();
      async.flushMicrotasks();
    });
  });

  test('err unauthorized refreshes once and re-auths with auth.refresh', () {
    fakeAsync((async) {
      final server = FakeRealtimeServer()..rejectTokens.add('tok-1');
      final h = _Harness(server: server, onRefresh: (_) => 'tok-2');
      h.client.connect();
      async.flushMicrotasks();

      expect(h.refreshCalls, ['tok-1']);
      final refresh = server.framesOfType('auth.refresh').single;
      expect(refresh['token'], 'tok-2');
      expect(refresh['id'], isA<String>());
      expect(h.client.currentStatus, RealtimeStatus.online);
      expect(server.connectCount, 1);
      h.client.dispose();
      async.flushMicrotasks();
    });
  });

  test('a second unauthorized stops the socket without retrying', () {
    fakeAsync((async) {
      final server = FakeRealtimeServer()..rejectTokens.addAll(['tok-1', 'x']);
      final h = _Harness(server: server, onRefresh: (_) => 'x');
      h.client.connect();
      async.flushMicrotasks();

      expect(h.refreshCalls, hasLength(1));
      expect(h.client.currentStatus, RealtimeStatus.offline);
      async.elapse(const Duration(minutes: 5));
      expect(server.connectCount, 1);
      expect(h.refreshCalls, hasLength(1));
    });
  });

  test('refresh that fails (session expired) stops the socket', () {
    fakeAsync((async) {
      final server = FakeRealtimeServer()..rejectTokens.add('tok-1');
      final h = _Harness(server: server, onRefresh: (_) => null);
      h.client.connect();
      async.flushMicrotasks();
      expect(h.client.currentStatus, RealtimeStatus.offline);
      expect(server.framesOfType('auth.refresh'), isEmpty);
      async.elapse(const Duration(minutes: 1));
      expect(server.connectCount, 1);
    });
  });

  test('signed out (no token): stays offline and does not dial', () {
    fakeAsync((async) {
      final h = _Harness()..access = null;
      h.client.connect();
      async.flushMicrotasks();
      expect(h.server.connectCount, 0);
      expect(h.client.currentStatus, RealtimeStatus.offline);
    });
  });

  test('disconnect closes the socket and stops reconnecting', () {
    fakeAsync((async) {
      final h = _Harness();
      h.client.connect();
      async.flushMicrotasks();
      h.client.disconnect();
      async.flushMicrotasks();
      expect(h.server.hasClient, isFalse);
      expect(h.client.currentStatus, RealtimeStatus.offline);
      async.elapse(const Duration(minutes: 5));
      expect(h.server.connectCount, 1);
      expect(h.server.framesOfType('ping'), isEmpty);
    });
  });

  test('pending sends fail when the socket drops', () {
    fakeAsync((async) {
      final h = _Harness(server: FakeRealtimeServer(autoAck: false));
      h.client.connect();
      async.flushMicrotasks();
      Object? error;
      h.client
          .send(ClientFrame.callSignal('call.end', {'callId': 'k1'}))
          .catchError((Object e) => error = e);
      async.flushMicrotasks();
      h.server.dropAll();
      async.flushMicrotasks();
      expect((error! as RealtimeError).code, 'disconnected');
      h.client.dispose();
      async.flushMicrotasks();
    });
  });

  test('reconnectNow skips the remaining backoff', () {
    fakeAsync((async) {
      final h = _Harness();
      h.client.connect();
      async.flushMicrotasks();
      h.server.refuse = true;
      h.server.dropAll();
      async.elapse(const Duration(seconds: 1)); // refused, next wait 2 s
      h.server.refuse = false;
      h.client.reconnectNow();
      async.flushMicrotasks();
      expect(h.server.connectCount, 3);
      expect(h.client.currentStatus, RealtimeStatus.online);
      h.client.dispose();
      async.flushMicrotasks();
    });
  });

  test('two clients on one fake server see the same server events', () {
    fakeAsync((async) {
      final server = FakeRealtimeServer();
      final a = _Harness(server: server);
      final b = _Harness(server: server);
      a.client.connect();
      b.client.connect();
      async.flushMicrotasks();
      server.serverSend({
        't': 'shopping.item',
        'listId': 'l1',
        'item': {'id': 'i1', 'name': 'চাল'},
        'op': 'upsert',
      });
      async.flushMicrotasks();
      for (final h in [a, b]) {
        final e = h.events.whereType<ShoppingItemEvent>().single;
        expect(e.item['name'], 'চাল');
      }
      unawaited(a.client.dispose());
      unawaited(b.client.dispose());
      async.flushMicrotasks();
    });
  });
}
