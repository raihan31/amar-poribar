import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/push_wiring.dart';
import '../../../data/api/api_providers.dart';
import '../../../presentation/providers/providers.dart';
import '../../family/state/active_family.dart';
import '../../family/state/family_providers.dart';
import '../data/recurring_repository.dart';
import 'recurring_reminders.dart';

/// Recurring bills of the active family. Tests override it with [FakeRecurringRepository].
final recurringRepositoryProvider = Provider<RecurringRepository>((ref) {
  final family = ref.watch(activeFamilyProvider);
  if (family == null) return const EmptyRecurringRepository();
  return ApiRecurringRepository(
    ref.watch(localStoreProvider),
    ref.watch(budgetApiProvider),
    family.id,
  );
});

/// Bumped after every change so the lists reload.
final recurringRefreshProvider = StateProvider<int>((ref) => 0);

final recurringTemplatesProvider = FutureProvider<List<RecurringTemplate>>((
  ref,
) {
  ref.watch(recurringRefreshProvider);
  return ref.watch(recurringRepositoryProvider).templates();
});

final recurringDraftsProvider = FutureProvider<List<RecurringDraft>>((ref) {
  ref.watch(recurringRefreshProvider);
  return ref.watch(recurringRepositoryProvider).drafts();
});

/// Owner and Admin change templates; members still answer drafts (server rules).
final canEditRecurringProvider = Provider<bool>(
  (ref) => ref.watch(currentRoleProvider).canEditAll,
);

final canAnswerRecurringProvider = Provider<bool>(
  (ref) => ref.watch(currentRoleProvider).canWriteLedger,
);

/// The phone side of local bill reminders. Tests override it with a fake.
final recurringReminderGatewayProvider = Provider<RecurringReminderGateway>(
  (ref) => LocalRecurringReminderGateway(),
);

final recurringReminderSchedulerProvider = Provider<RecurringReminderScheduler>(
  (ref) =>
      RecurringReminderScheduler(ref.watch(recurringReminderGatewayProvider)),
);

/// Schedules local reminders for [templates] when push is unavailable (FR-NOT-03).
Future<void> syncRecurringReminders(
  WidgetRef ref,
  List<RecurringTemplate> templates, {
  required ({String title, String body}) Function(RecurringTemplate t) text,
}) async {
  try {
    final hasPush = await ref.read(pushServiceProvider).token() != null;
    await ref.read(recurringReminderSchedulerProvider).sync(
          templates,
          pushAvailable: hasPush,
          nowUtc: DateTime.now().toUtc(),
          text: text,
        );
  } catch (_) {
    // No plugin or no permission: reminders are best effort.
  }
}
