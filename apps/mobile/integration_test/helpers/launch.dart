// Launch helper for the deep-link integration tests (T-MOB-74): the real `AmarPoribarApp` and
// router over in-memory fakes, with a `FakePushService` so a notification tap goes through the
// production path (`push.opened` -> `PushRouter` -> `deepLinkProvider` -> router).
import 'package:amar_poribar/app/app.dart';
import 'package:amar_poribar/app/push_wiring.dart';
import 'package:amar_poribar/app/redirects.dart';
import 'package:amar_poribar/app/router.dart';
import 'package:amar_poribar/core/push/push_service.dart';
import 'package:amar_poribar/core/vibration/vibration_engine.dart';
import 'package:amar_poribar/data/api/api_client.dart';
import 'package:amar_poribar/data/auth/session_manager.dart';
import 'package:amar_poribar/data/auth/token_store.dart';
import 'package:amar_poribar/data/database/database.dart';
import 'package:amar_poribar/data/database/local_store.dart';
import 'package:amar_poribar/features/budgets/state/budget_providers.dart';
import 'package:amar_poribar/features/call/state/call_providers.dart';
import 'package:amar_poribar/features/chat/data/fake_chat_repository.dart';
import 'package:amar_poribar/features/chat/state/chat_providers.dart';
import 'package:amar_poribar/presentation/providers/auth_provider.dart';
import 'package:amar_poribar/presentation/providers/providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mocktail/mocktail.dart';

import '../../test/helpers/call_ui_fakes.dart';
import '../../test/helpers/fake_realtime_server.dart';

class _Api extends Mock implements ApiClient {}

class _MemoryTokens implements TokenStore {
  @override
  Future<Tokens?> read() async => null;
  @override
  Future<void> write(Tokens t) async {}
  @override
  Future<void> clear() async {}
}

/// An [AuthNotifier] whose state the test sets directly.
class LaunchAuth extends AuthNotifier {
  LaunchAuth()
      : super(
          _Api(),
          SessionManager(
            store: _MemoryTokens(),
            refresh: (_) async => throw UnimplementedError(),
          ),
        );

  void set(AuthState s) => state = s;
}

const launchFamily = FamilyInfo('f1', 'রহিম পরিবার', 'owner');
const signedOutState = AuthState(loaded: true);
const signedInState = AuthState(
  loaded: true,
  token: 't',
  families: [launchFamily],
);

class Launched {
  Launched(this.router, this.auth, this.push, this.container, this.call);

  final GoRouter router;
  final LaunchAuth auth;
  final FakePushService push;
  final ProviderContainer container;

  /// The call session behind `callSessionProvider` (ringing when a call push is opened).
  final SessionRig call;

  String get location =>
      router.routerDelegate.currentConfiguration.uri.toString();

  String get path => router.routerDelegate.currentConfiguration.uri.path;

  /// A link from outside the app (custom scheme or https), as the OS hands it to the router.
  Future<void> openLink(WidgetTester t, String link) async {
    final uri = Uri.parse(link);
    router.go(uri.scheme == 'https' ? uri.path : link);
    await t.pumpAndSettle();
  }

  /// The user taps a notification carrying [data] while the app is closed or in the background.
  ///
  /// [settle] is false for screens with an endless animation (the buzz card pulses).
  Future<void> tap(
    WidgetTester t,
    Map<String, String> data, {
    bool settle = true,
  }) async {
    push.tap(PushMessage(data));
    if (settle) {
      await t.pumpAndSettle();
    } else {
      await t.pump(const Duration(milliseconds: 500));
      await t.pump(const Duration(milliseconds: 500));
    }
  }
}

/// Starts the app. [auth] is the stored session on a cold start.
Future<Launched> launchApp(
  WidgetTester t, {
  AuthState auth = signedInState,
  bool welcomeDone = true,
  List<Override> overrides = const [],
}) async {
  final store = await LocalStore.open(AppDatabase.memory());
  final fake = LaunchAuth()..set(auth);
  final push = FakePushService();
  final rig = SessionRig();
  final container = ProviderContainer(
    overrides: [
      localStoreProvider.overrideWithValue(store),
      authProvider.overrideWith((ref) => fake),
      tokenStoreProvider.overrideWithValue(_MemoryTokens()),
      welcomeDoneProvider.overrideWith((ref) => welcomeDone),
      spokenAlertWiringProvider.overrideWith((ref) {}),
      ...realtimeFakes(FakeRealtimeServer()),
      pushServiceProvider.overrideWithValue(push),
      chatRepositoryProvider.overrideWithValue(FakeChatRepository()),
      callFamilyOverride,
      callSessionProvider.overrideWith((ref) => rig.session),
      vibrationEngineProvider.overrideWithValue(RecordingVibrationEngine()),
      wakelockProvider.overrideWithValue(RecordingWakelockService()),
      ...overrides,
    ],
  );
  addTearDown(container.dispose);
  await t.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: const AmarPoribarApp(),
    ),
  );
  await t.pumpAndSettle();
  return Launched(container.read(routerProvider), fake, push, container, rig);
}
