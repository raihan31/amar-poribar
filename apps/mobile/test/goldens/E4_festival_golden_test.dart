// ignore_for_file: file_names
import 'package:amar_poribar/features/budgets/data/festival_repository.dart';
import 'package:amar_poribar/features/budgets/state/budget_providers.dart';
import 'package:amar_poribar/features/budgets/ui/festival_new_screen.dart';
import 'package:amar_poribar/features/home/state/home_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'golden_config.dart';

/// Board: FestivalNew.dc.html (15 to 20 June, total 50,000).
List<Override> _overrides() => [
      festivalRepositoryProvider.overrideWithValue(FakeFestivalRepository()),
      homeClockProvider.overrideWithValue(() => DateTime.utc(2027, 6, 15, 4)),
    ];

void main() {
  goldenScreen(
    'E4_festival',
    const FestivalNewScreen(),
    overrides: _overrides(),
  );
  goldenScreen(
    'E4_festival',
    const FestivalNewScreen(),
    overrides: _overrides(),
    dark: true,
  );
}
