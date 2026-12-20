import 'dart:async';

import 'package:amar_poribar/app/buzz_wiring.dart';
import 'package:amar_poribar/core/push/push_store.dart';
import 'package:amar_poribar/core/vibration/vibration_engine.dart';
import 'package:amar_poribar/data/auth/token_store.dart';
import 'package:amar_poribar/data/database/local_store.dart';
import 'package:amar_poribar/data/realtime/realtime_providers.dart';
import 'package:amar_poribar/features/billing/data/billing_repository.dart';
import 'package:amar_poribar/features/billing/state/billing_providers.dart';
import 'package:amar_poribar/features/budgets/data/budget_repository.dart';
import 'package:amar_poribar/features/budgets/state/budget_providers.dart';
import 'package:amar_poribar/features/buzz/state/buzz_providers.dart';
import 'package:amar_poribar/features/call/data/call_repository.dart';
import 'package:amar_poribar/features/chat/data/fake_chat_repository.dart';
import 'package:amar_poribar/features/chat/state/chat_providers.dart';
import 'package:amar_poribar/features/family/data/fake_family_repository.dart';
import 'package:amar_poribar/features/family/data/invite_repository.dart';
import 'package:amar_poribar/features/family/data/member_admin_repository.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';
import 'package:amar_poribar/features/family/state/family_tab_providers.dart';
import 'package:amar_poribar/features/home/data/home_repository.dart';
import 'package:amar_poribar/features/home/state/home_providers.dart';
import 'package:amar_poribar/features/notifications/data/inbox_repository.dart';
import 'package:amar_poribar/features/notifications/state/inbox_providers.dart';
import 'package:amar_poribar/features/presence/data/presence_repository.dart';
import 'package:amar_poribar/features/presence/state/presence_provider.dart';
import 'package:amar_poribar/presentation/providers/auth_provider.dart';
import 'package:amar_poribar/presentation/providers/providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'fake_realtime_server.dart';
import 'fake_voice_service.dart';

/// A clock tests can move by hand.
class FakeClock {
  DateTime _now;
  FakeClock([DateTime? start]) : _now = start ?? DateTime.utc(2026, 11, 9, 4);

  DateTime now() => _now;
  void advance(Duration d) => _now = _now.add(d);
}

/// The overrides every screen test starts with. [store] is opened by `pumpApp` (an in-memory
/// `AppDatabase.memory()`).
///
/// Each screen task adds its `Fake<Feature>Repository` override here, one line per fake.
List<Override> defaultFakes({
  required LocalStore store,
  required FakeVoiceService voice,
  TokenStore? tokens,
}) =>
    [
      localStoreProvider.overrideWithValue(store),
      tokenStoreProvider.overrideWithValue(tokens ?? MemoryTokenStore()),
      voiceServiceProvider.overrideWithValue(voice),
      familyRepositoryProvider.overrideWithValue(FakeFamilyRepository()),
      myUserIdProvider.overrideWith((ref) async => FakeFamilyRepository.meId),
      inviteRepositoryProvider.overrideWithValue(FakeInviteRepository()),
      // Calls (T-MOB-70): never a real session; a test that needs one overrides this.
      callRepositoryProvider
          .overrideWithValue(FakeCallEntryRepository(fail: true)),
      inviteClockProvider.overrideWithValue(() => DateTime.utc(2026, 11, 9, 4)),
      // Home: no database streams in widget tests; a test that needs budgets overrides the last one
      // with `topBudgetWarningProvider.overrideWith(realTopBudgetWarning)`.
      homeRepositoryProvider.overrideWithValue(FakeHomeRepository()),
      topBudgetWarningProvider.overrideWithValue(null),
      inboxRepositoryProvider.overrideWithValue(FakeInboxRepository()),
      budgetRepositoryProvider.overrideWithValue(FakeBudgetRepository()),
      // Budgets: the app-wide spoken-alert listener opens a database stream; tests start it by hand.
      spokenAlertWiringProvider.overrideWith((ref) {}),
      // Realtime (T-MOB-36): never a real socket in widget tests. To drive events, pass
      // `realtimeFakes(server)` in the test's overrides.
      realtimeConnectorProvider.overrideWithValue(FakeRealtimeServer().connect),
      connectivityChangesProvider.overrideWithValue(const Stream.empty()),
      // Presence (T-MOB-44): nothing known, so avatars fall back to `Member.online`.
      presenceRepositoryProvider.overrideWithValue(FakePresenceRepository()),
      chatRepositoryProvider.overrideWithValue(FakeChatRepository()),
      // Buzz (T-MOB-41): read the recorder back with `appContainer(t).read(vibrationEngineProvider)`.
      nudgeRepositoryProvider.overrideWithValue(FakeNudgeRepository()),
      vibrationEngineProvider.overrideWithValue(RecordingVibrationEngine()),
      // Family tab (T-MOB-47): one pending invite; sharing is a no-op.
      memberAdminRepositoryProvider
          .overrideWithValue(FakeMemberAdminRepository()),
      shareTextProvider.overrideWithValue((_) async {}),
      // Buzz receive (T-MOB-42): no SharedPreferences or notification plugin in widget tests.
      pushKeyValueStoreProvider.overrideWith((ref) => MemoryKeyValueStore()),
      notificationTapsProvider.overrideWithValue(const Stream.empty()),
      // Billing (T-MOB-65): the three plans, the free plan active, nothing paid.
      billingRepositoryProvider.overrideWithValue(FakeBillingRepository()),
      // No database streams in widget tests; a test that needs a quota overrides this.
      entitlementsProvider.overrideWith((ref) => Stream.value(null)),
      // <feature fakes go here>
    ];
