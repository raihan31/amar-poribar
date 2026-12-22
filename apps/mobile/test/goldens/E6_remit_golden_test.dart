// ignore_for_file: file_names
import 'package:amar_poribar/domain/models/role.dart';
import 'package:amar_poribar/features/accounts/data/account_repository.dart';
import 'package:amar_poribar/features/accounts/state/account_providers.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';
import 'package:amar_poribar/features/home/state/home_providers.dart';
import 'package:amar_poribar/features/reports/data/remittance_repository.dart';
import 'package:amar_poribar/features/reports/data/report_repository.dart';
import 'package:amar_poribar/features/reports/state/report_providers.dart';
import 'package:amar_poribar/features/reports/ui/remit_screen.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'golden_config.dart';

/// Board: Remit.dc.html (November 2026).
List<Override> _overrides() => [
      remittanceRepositoryProvider
          .overrideWithValue(FakeRemittanceRepository()),
      reportRepositoryProvider.overrideWithValue(
        FakeReportRepository(
          data: const ReportData(
            month: '2026-11',
            incomePaisa: 4000000,
            expensePaisa: 3560000,
            previousExpensePaisa: 0,
            byCategory: [
              ReportRow('c1', 'বাজার', 1680000),
              ReportRow('c2', 'ভাড়া', 1200000),
              ReportRow('c3', 'বিল', 520000),
              ReportRow('c4', 'অন্য', 160000),
            ],
          ),
        ),
      ),
      accountsProvider.overrideWith(
        (ref) => Stream.value(const [
          Account(id: 'a1', name: 'ক্যাশ', type: 'cash', balancePaisa: 845000),
          Account(id: 'a2', name: 'বিকাশ', type: 'mfs', balancePaisa: 1230000),
          Account(
            id: 'a3',
            name: 'ব্যাংক',
            type: 'bank',
            balancePaisa: 9500000,
          ),
        ]),
      ),
      currentRoleProvider.overrideWithValue(FamilyRole.viewer),
      homeClockProvider.overrideWithValue(() => DateTime.utc(2026, 11, 9, 4)),
    ];

void main() {
  goldenScreen('E6_remit', const RemitScreen(), overrides: _overrides());
}
