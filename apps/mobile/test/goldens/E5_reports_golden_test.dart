// ignore_for_file: file_names
import 'package:amar_poribar/domain/models/role.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';
import 'package:amar_poribar/features/home/state/home_providers.dart';
import 'package:amar_poribar/features/reports/data/report_repository.dart';
import 'package:amar_poribar/features/reports/state/report_providers.dart';
import 'package:amar_poribar/features/reports/ui/reports_screen.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'golden_config.dart';

/// Board: Reports.dc.html (November 2026).
List<Override> _overrides() => [
      reportRepositoryProvider.overrideWithValue(
        FakeReportRepository(
          trendPaisa: [3500000, 3900000, 3700000, 4500000, 4200000, 4250000],
        ),
      ),
      currentRoleProvider.overrideWithValue(FamilyRole.owner),
      homeClockProvider.overrideWithValue(() => DateTime.utc(2026, 11, 9, 4)),
    ];

void main() {
  goldenScreen('E5_reports', const ReportsScreen(), overrides: _overrides());
  goldenScreen(
    'E5_reports',
    const ReportsScreen(),
    overrides: _overrides(),
    dark: true,
  );
}
