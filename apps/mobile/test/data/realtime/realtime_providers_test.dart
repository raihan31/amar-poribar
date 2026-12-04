import 'dart:async';

import 'package:amar_poribar/app/push_wiring.dart';
import 'package:amar_poribar/data/auth/session_manager.dart';
import 'package:amar_poribar/data/auth/token_store.dart';
import 'package:amar_poribar/data/realtime/realtime_providers.dart';
import 'package:amar_poribar/domain/models/api/me.dart';
import 'package:amar_poribar/features/family/state/active_family.dart';
import 'package:amar_poribar/features/notifications/data/inbox_repository.dart';
import 'package:amar_poribar/features/notifications/state/inbox_providers.dart';
import 'package:amar_poribar/presentation/providers/auth_provider.dart';
import 'package:fake_async/fake_async.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/fake_auth.dart';
import '../../helpers/fake_realtime_server.dart';

RealtimeClient _client(FakeRealtimeServer s) => RealtimeClient(
      connector: s.connect,
      accessToken: () async => 'tok',
      refreshToken: (_) async => null,
      deviceId: () async => 'dev',
    );

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('realtimeUri maps the REST base to ws(s)://…/v1/ws', () {
    expect(
      realtimeUri('http://10.0.2.2:3000').toString(),
      'ws://10.0.2.2:3000/v1/ws',
    );
    expect(
      realtimeUri('https://api.example.com/').toString(),
      'wss://api.example.com/v1/ws',
    );
  });

  group('RealtimeLifecycle', () {
    test('connects when signed in and resumed; disconnects on sign-out', () {
      fakeAsync((async) {
        final server = FakeRealtimeServer();
        final c = _client(server);
        final l = RealtimeLifecycle(c);
        async.flushMicrotasks();
        expect(server.connectCount, 0);

        l.setSignedIn(true);
        async.flushMicrotasks();
        expect(c.currentStatus, RealtimeStatus.online);

        l.setSignedIn(false);
        async.flushMicrotasks();
        expect(c.currentStatus, RealtimeStatus.offline);
        expect(server.hasClient, isFalse);
        c.dispose();
        async.flushMicrotasks();
      });
    });

    test('stays connected 30 s after pause, then disconnects', () {
      fakeAsync((async) {
        final server = FakeRealtimeServer();
        final c = _client(server);
        final l = RealtimeLifecycle(c)..setSignedIn(true);
        async.flushMicrotasks();

        l.onAppLifecycle(AppLifecycleState.inactive);
        l.onAppLifecycle(AppLifecycleState.paused);
        async.elapse(const Duration(seconds: 29));
        expect(c.currentStatus, RealtimeStatus.online);
        async.elapse(const Duration(seconds: 1));
        expect(c.currentStatus, RealtimeStatus.offline);

        l.onAppLifecycle(AppLifecycleState.resumed);
        async.flushMicrotasks();
        expect(c.currentStatus, RealtimeStatus.online);
        expect(server.connectCount, 2);
        c.dispose();
        async.flushMicrotasks();
      });
    });

    test('resuming within the grace keeps the same socket', () {
      fakeAsync((async) {
        final server = FakeRealtimeServer();
        final c = _client(server);
        final l = RealtimeLifecycle(c)..setSignedIn(true);
        async.flushMicrotasks();
        l.onAppLifecycle(AppLifecycleState.paused);
        async.elapse(const Duration(seconds: 10));
        l.onAppLifecycle(AppLifecycleState.resumed);
        async.elapse(const Duration(minutes: 1));
        expect(c.currentStatus, RealtimeStatus.online);
        expect(server.connectCount, 1);
        c.dispose();
        async.flushMicrotasks();
      });
    });

    test('network back skips the backoff wait', () {
      fakeAsync((async) {
        final server = FakeRealtimeServer();
        final c = _client(server);
        final l = RealtimeLifecycle(c)..setSignedIn(true);
        async.flushMicrotasks();
        server.refuse = true;
        server.dropAll();
        async.elapse(const Duration(seconds: 1)); // refused
        async.elapse(const Duration(seconds: 1)); // still waiting (2 s at most)
        server.refuse = false;
        l.onNetwork(false);
        async.flushMicrotasks();
        expect(c.currentStatus, RealtimeStatus.offline);
        l.onNetwork(true);
        async.flushMicrotasks();
        expect(c.currentStatus, RealtimeStatus.online);
        c.dispose();
        async.flushMicrotasks();
      });
    });
  });

  group('providers', () {
    late FakeRealtimeServer server;
    late StreamController<bool> network;
    late FakeAuthNotifier auth;
    late FakeInboxRepository inbox;
    final family = StateProvider<FamilyInfo?>(
      (ref) => const FamilyInfo('fam-1', 'Rahman', 'owner'),
    );

    ProviderContainer make() {
      server = FakeRealtimeServer();
      network = StreamController<bool>.broadcast();
      auth = FakeAuthNotifier(const AuthState(loaded: true));
      inbox = FakeInboxRepository();
      final sm = SessionManager(
        store: MemoryTokenStore(
          Tokens(
            access: 'acc',
            refresh: 'ref',
            accessExpiresAt: DateTime.now().add(const Duration(hours: 1)),
          ),
        ),
        refresh: (_) async => throw UnimplementedError(),
      );
      final c = ProviderContainer(
        overrides: [
          realtimeConnectorProvider.overrideWithValue(server.connect),
          sessionManagerProvider.overrideWithValue(sm),
          deviceIdProvider.overrideWithValue(() async => 'dev-9'),
          authProvider.overrideWith((ref) => auth),
          activeFamilyProvider.overrideWith((ref) => ref.watch(family)),
          inboxRepositoryProvider.overrideWithValue(inbox),
          connectivityChangesProvider.overrideWithValue(network.stream),
        ],
      );
      addTearDown(() async {
        c.dispose();
        await network.close();
      });
      return c;
    }

    test(
        'signed in: socket opens with token, device and active family; '
        'inbox catches up', () async {
      final c = make();
      final status = c.listen(realtimeStatusProvider, (_, __) {});
      c.read(realtimeLifecycleProvider);
      await pumpEventQueue();
      expect(server.connectCount, 0);

      auth.set(const AuthState(loaded: true, token: 'acc'));
      await pumpEventQueue();
      final a = server.framesOfType('auth').single;
      expect(a['token'], 'acc');
      expect(a['deviceId'], 'dev-9');
      expect(a['familyId'], 'fam-1');
      expect(inbox.refreshCount, 1);
      expect(status.read().valueOrNull, RealtimeStatus.online);
    });

    test('active family change re-auths; sign-out disconnects', () async {
      final c = make();
      auth.set(const AuthState(loaded: true, token: 'acc'));
      c.read(realtimeLifecycleProvider);
      await pumpEventQueue();
      expect(server.connectCount, 1);

      c.read(family.notifier).state = const FamilyInfo('fam-2', 'B', 'member');
      await pumpEventQueue();
      expect(server.framesOfType('auth').last['familyId'], 'fam-2');
      expect(server.connectCount, 1);

      auth.set(const AuthState(loaded: true));
      await pumpEventQueue();
      expect(server.hasClient, isFalse);
      expect(
        c.read(realtimeClientProvider).currentStatus,
        RealtimeStatus.offline,
      );
    });

    test('network event while waiting to retry reconnects', () async {
      final c = make();
      auth.set(const AuthState(loaded: true, token: 'acc'));
      c.read(realtimeLifecycleProvider);
      await pumpEventQueue();
      server.dropAll();
      await pumpEventQueue();
      expect(
        c.read(realtimeClientProvider).currentStatus,
        RealtimeStatus.offline,
      );
      network.add(true);
      await pumpEventQueue();
      expect(server.connectCount, 2);
      expect(
        c.read(realtimeClientProvider).currentStatus,
        RealtimeStatus.online,
      );
    });
  });
}
