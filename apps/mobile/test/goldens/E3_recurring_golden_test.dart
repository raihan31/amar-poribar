// ignore_for_file: file_names
import 'package:amar_poribar/domain/models/role.dart';
import 'package:amar_poribar/features/accounts/data/account_repository.dart';
import 'package:amar_poribar/features/accounts/state/account_providers.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';
import 'package:amar_poribar/features/home/state/home_providers.dart';
import 'package:amar_poribar/features/recurring/data/recurring_repository.dart';
import 'package:amar_poribar/features/recurring/state/recurring_providers.dart';
import 'package:amar_poribar/features/recurring/state/recurring_reminders.dart';
import 'package:amar_poribar/features/recurring/ui/recurring_screen.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'golden_config.dart';

class _NoGateway implements RecurringReminderGateway {
  @override
  Future<void> scheduleOnce({
    required int id,
    required String title,
    required String body,
    required DateTime whenUtc,
  }) async {}

  @override
  Future<void> cancel(int id) async {}
}

/// Board: Recurring.dc.html. বাসা ভাড়া ৳১২,০০০ (৫), সাহায্যকারীর বেতন ৳৪,০০০ (১), ইন্টারনেট ৳৮০০ (১০).
List<Override> _overrides() {
  const rent = RecurringTemplate(
    id: 'r1',
    name: 'বাসা ভাড়া',
    amountPaisa: 1200000,
    accountId: 'a-cash',
    dayOfMonth: 5,
    startsOn: '2026-01-01',
  );
  const helper = RecurringTemplate(
    id: 'r2',
    name: 'সাহায্যকারীর বেতন',
    amountPaisa: 400000,
    dayOfMonth: 1,
    startsOn: '2026-01-01',
  );
  const net = RecurringTemplate(
    id: 'r3',
    name: 'ইন্টারনেট',
    amountPaisa: 80000,
    dayOfMonth: 10,
    startsOn: '2026-01-01',
  );
  return [
    recurringRepositoryProvider.overrideWithValue(
      FakeRecurringRepository(
        templates: [rent, helper, net],
        drafts: [const RecurringDraft(rent, '2026-11-05')],
      ),
    ),
    recurringReminderGatewayProvider.overrideWithValue(_NoGateway()),
    currentRoleProvider.overrideWithValue(FamilyRole.owner),
    homeClockProvider.overrideWithValue(() => DateTime.utc(2026, 11, 5, 4)),
    accountsProvider.overrideWith(
      (ref) => Stream.value(const [
        Account(id: 'a-cash', name: 'ক্যাশ', type: 'cash'),
      ]),
    ),
  ];
}

void main() {
  goldenScreen(
    'E3_recurring',
    const RecurringScreen(),
    overrides: _overrides(),
  );
  goldenScreen(
    'E3_recurring',
    const RecurringScreen(),
    overrides: _overrides(),
    dark: true,
  );
}
