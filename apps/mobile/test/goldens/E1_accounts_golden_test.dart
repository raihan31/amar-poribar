// ignore_for_file: file_names
import 'package:amar_poribar/domain/models/member.dart';
import 'package:amar_poribar/domain/models/role.dart';
import 'package:amar_poribar/features/accounts/data/account_repository.dart';
import 'package:amar_poribar/features/accounts/state/account_providers.dart';
import 'package:amar_poribar/features/accounts/ui/accounts_screen.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';
import 'package:amar_poribar/features/home/state/home_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'golden_config.dart';

/// Board: Accounts.dc.html. ক্যাশ, আম্মুর বিকাশ (আম্মু), নগদ, ব্যাংক, কার্ড; total ৳১,২৪,৮৫০.
List<Override> _overrides() => [
      accountRepositoryProvider.overrideWithValue(FakeAccountRepository()),
      currentRoleProvider.overrideWithValue(FamilyRole.owner),
      homeOfflineProvider.overrideWithValue(false),
      membersProvider.overrideWith(
        (ref) => Stream.value(const [
          Member(userId: 'u-abbu', name: 'আব্বু', role: FamilyRole.owner),
          Member(userId: 'u-ammu', name: 'আম্মু', role: FamilyRole.admin),
        ]),
      ),
    ];

void main() {
  goldenScreen('E1_accounts', const AccountsScreen(), overrides: _overrides());
  goldenScreen(
    'E1_accounts',
    const AccountsScreen(),
    overrides: _overrides(),
    dark: true,
  );
}
