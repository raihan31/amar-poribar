// ignore_for_file: file_names
import 'package:amar_poribar/domain/models/role.dart';
import 'package:amar_poribar/features/billing/data/billing_repository.dart';
import 'package:amar_poribar/features/billing/state/billing_providers.dart';
import 'package:amar_poribar/features/billing/ui/plans_screen.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';

import 'golden_config.dart';

/// Board: Plans.dc.html (owner on the free plan). The quota card needs a database row, so the
/// golden shows the board without it; the card has its own widget test.
void main() {
  goldenScreen(
    'E7_plans',
    const PlansScreen(),
    overrides: [
      billingRepositoryProvider.overrideWithValue(FakeBillingRepository()),
      currentRoleProvider.overrideWithValue(FamilyRole.owner),
    ],
  );
}
