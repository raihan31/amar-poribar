import 'dart:async';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import '../../app/push_wiring.dart' show deviceIdProvider;
import '../../features/chat/state/chat_providers.dart'
    show chatRepositoryProvider;
import '../../features/family/state/active_family.dart';
import '../../features/notifications/state/inbox_providers.dart';
import '../../presentation/providers/auth_provider.dart';
import '../api/api_client.dart' show kApiUrl;
import 'catch_up.dart';
import 'realtime_client.dart';

export 'realtime_client.dart';

/// `ws(s)://<api host>/v1/ws` from the REST base URL (`--dart-define=API_URL`).
Uri realtimeUri(String apiUrl) {
  final base = Uri.parse(apiUrl);
  final path = base.path.endsWith('/')
      ? base.path.substring(0, base.path.length - 1)
      : base.path;
  return base.replace(
    scheme: base.scheme == 'https' ? 'wss' : 'ws',
    path: '$path/v1/ws',
  );
}

/// Opens a real socket. Tests override with `FakeRealtimeServer.connect`.
final realtimeConnectorProvider = Provider<SocketConnector>((ref) {
  final uri = realtimeUri(kApiUrl);
  return () => WebSocketChannel.connect(uri);
});

/// What runs after each (re)connect to fetch events missed offline. Chat (T-MOB-37) and
/// shopping (T-MOB-63) repositories add themselves here.
final realtimeCatchUpsProvider = Provider<List<CatchUp>>((ref) {
  return [
    CatchUpFn(() => ref.read(inboxRepositoryProvider).refresh()),
    CatchUpFn(() => ref.read(chatRepositoryProvider).catchUp()),
  ];
});

/// The app's single realtime socket.
final realtimeClientProvider = Provider<RealtimeClient>((ref) {
  final session = ref.watch(sessionManagerProvider);
  final client = RealtimeClient(
    connector: ref.watch(realtimeConnectorProvider),
    accessToken: session.validAccessToken,
    refreshToken: session.refreshAfterRejection,
    deviceId: ref.watch(deviceIdProvider),
    familyId: ref.read(activeFamilyProvider)?.id,
    catchUps: ref.watch(realtimeCatchUpsProvider),
  );
  ref.onDispose(client.dispose);
  return client;
});

/// `connecting | online | offline`, current value first.
final realtimeStatusProvider = StreamProvider<RealtimeStatus>((ref) async* {
  final client = ref.watch(realtimeClientProvider);
  yield client.currentStatus;
  yield* client.status;
});

/// Fires when the network changes; `true` when some network is available.
final connectivityChangesProvider = Provider<Stream<bool>>((ref) {
  return Connectivity().onConnectivityChanged.map(
        (r) => r.any((c) => c != ConnectivityResult.none),
      );
});

/// Decides when the socket is open: signed in and the app in the foreground. After the app is
/// paused it stays connected for [pauseGrace] and then disconnects (FCM covers the background).
/// A network change while wanted reconnects at once instead of waiting out the backoff.
class RealtimeLifecycle {
  RealtimeLifecycle(
    this.client, {
    this.pauseGrace = const Duration(seconds: 30),
  });

  final RealtimeClient client;
  final Duration pauseGrace;

  bool _signedIn = false;
  bool _foreground = true;
  Timer? _grace;

  bool get wantsConnection => _signedIn && _foreground;

  void setSignedIn(bool signedIn) {
    if (_signedIn == signedIn) return;
    _signedIn = signedIn;
    _apply();
  }

  void onAppLifecycle(AppLifecycleState s) {
    final foreground = s == AppLifecycleState.resumed;
    // `inactive` is a transient state (dialogs, app switcher): keep the current decision.
    if (s == AppLifecycleState.inactive) return;
    if (_foreground == foreground) return;
    _foreground = foreground;
    _apply();
  }

  void onNetwork(bool available) {
    if (available && wantsConnection) unawaited(client.reconnectNow());
  }

  void _apply() {
    if (!_signedIn) {
      _grace?.cancel();
      _grace = null;
      unawaited(client.disconnect());
      return;
    }
    if (_foreground) {
      _grace?.cancel();
      _grace = null;
      unawaited(client.connect());
      return;
    }
    _grace ??= Timer(pauseGrace, () {
      _grace = null;
      if (!_foreground) unawaited(client.disconnect());
    });
  }

  void dispose() {
    _grace?.cancel();
    _grace = null;
  }
}

/// Binds [realtimeClientProvider] to sign-in, the app lifecycle, the network and the active
/// family. Watch it once from the app widget (done by the first realtime screen task).
final realtimeLifecycleProvider = Provider<RealtimeLifecycle>((ref) {
  final client = ref.watch(realtimeClientProvider);
  final lifecycle = RealtimeLifecycle(client);
  ref.onDispose(lifecycle.dispose);

  ref.listen<String?>(
    activeFamilyProvider.select((f) => f?.id),
    (_, id) => unawaited(client.switchFamily(id)),
    fireImmediately: true,
  );
  ref.listen<bool>(
    authProvider.select((s) => s.signedIn),
    (_, signedIn) => lifecycle.setSignedIn(signedIn),
    fireImmediately: true,
  );

  final listener =
      AppLifecycleListener(onStateChange: lifecycle.onAppLifecycle);
  ref.onDispose(listener.dispose);

  final sub = ref.watch(connectivityChangesProvider).listen(
        lifecycle.onNetwork,
        onError: (Object _) {}, // no plugin (tests, desktop): no network events
      );
  ref.onDispose(sub.cancel);
  return lifecycle;
});
