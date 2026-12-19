// ignore_for_file: file_names
import 'package:amar_poribar/domain/models/api/me.dart';
import 'package:amar_poribar/features/family/data/family_list_repository.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';
import 'package:amar_poribar/features/family/ui/family_switch_screen.dart';
import 'package:amar_poribar/presentation/providers/auth_provider.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../app/router_test.dart' show FakeAuth;
import 'golden_config.dart';

/// Board: FamilySwitch.dc.html. রহিম পরিবার (owner, open now) and দাদা-দাদির বাড়ি (member, 3 new,
/// 1 alert).
List<Override> _overrides() {
  final fake = FakeAuth()
    ..set(
      const AuthState(
        loaded: true,
        token: 't',
        families: [
          FamilyInfo('f1', 'রহিম পরিবার', 'owner'),
          FamilyInfo('f2', 'দাদা-দাদির বাড়ি', 'member'),
        ],
      ),
    );
  return [
    authProvider.overrideWith((ref) => fake),
    familyCountsProvider.overrideWith(
      (ref) async => {
        'f1': const FamilyCounts(members: 5),
        'f2': const FamilyCounts(members: 4, unreadChat: 3, alerts: 1),
      },
    ),
  ];
}

void main() {
  goldenScreen(
    'F2_family_switch',
    const FamilySwitchScreen(),
    overrides: _overrides(),
  );
  goldenScreen(
    'F2_family_switch',
    const FamilySwitchScreen(),
    overrides: _overrides(),
    dark: true,
  );
}
