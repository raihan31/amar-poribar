import 'package:amar_poribar/domain/models/role.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';
import 'package:amar_poribar/features/home/state/home_providers.dart';
import 'package:amar_poribar/features/reports/data/report_repository.dart';
import 'package:amar_poribar/features/reports/state/report_providers.dart';
import 'package:amar_poribar/features/reports/ui/reports_screen.dart';
import 'package:amar_poribar/features/transactions/state/transactions_controller.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/pump_app.dart';

List<Override> _over(
  FakeReportRepository repo, {
  FamilyRole role = FamilyRole.owner,
  List<(String, String)>? shared,
}) =>
    [
      reportRepositoryProvider.overrideWithValue(repo),
      currentRoleProvider.overrideWithValue(role),
      homeClockProvider.overrideWithValue(() => DateTime.utc(2026, 11, 9, 4)),
      if (shared != null)
        csvSharerProvider.overrideWithValue((name, csv) async {
          shared.add((name, csv));
        }),
    ];

Future<void> _settle(WidgetTester t) async {
  await t.pump();
  await t.pump(const Duration(milliseconds: 50));
  await t.pump(const Duration(milliseconds: 50));
}

void main() {
  testWidgets('segments switch between category, member and account',
      (t) async {
    final repo = FakeReportRepository(trendPaisa: [3, 4, 5, 6, 7, 8]);
    await pumpApp(t, const ReportsScreen(), overrides: _over(repo));
    await _settle(t);
    expect(find.text('রিপোর্ট'), findsOneWidget);
    expect(find.text('গত মাসের চেয়ে ৳ ৩,২০০ বেশি খরচ'), findsOneWidget);
    expect(find.text('বাজার'), findsOneWidget);
    expect(find.text('আব্বু'), findsNothing);
    await t.tap(find.text('সদস্য'));
    await _settle(t);
    expect(find.text('আব্বু'), findsOneWidget);
    expect(find.text('বাজার'), findsNothing);
    await t.tap(find.text('অ্যাকাউন্ট'));
    await _settle(t);
    expect(find.text('বিকাশ'), findsOneWidget);
  });

  testWidgets('segment buttons are 56 dp tall', (t) async {
    await pumpApp(
      t,
      const ReportsScreen(),
      overrides: _over(FakeReportRepository()),
    );
    await _settle(t);
    final box = find.ancestor(
      of: find.text('✓ খাত'),
      matching: find.byType(Container),
    );
    expect(t.getSize(box.first).height, ReportsScreen.segmentHeight);
  });

  testWidgets('each row says the share in words, not only in percent',
      (t) async {
    await pumpApp(
      t,
      const ReportsScreen(),
      overrides: _over(FakeReportRepository()),
    );
    await _settle(t);
    // 16,800 of 42,500 is about 40 percent: a third. 12,000 is 28 percent: a quarter.
    expect(find.text('প্রায় তিন ভাগের এক ভাগ · ৪০%'), findsOneWidget);
    expect(find.text('প্রায় চার ভাগের এক ভাগ · ২৮%'), findsOneWidget);
    expect(find.text('প্রায় পাঁচ ভাগের এক ভাগ · ১২%'), findsNothing);
  });

  testWidgets('trend shows month and amount under each bar, zero months too', (
    t,
  ) async {
    final repo =
        FakeReportRepository(trendPaisa: [0, 0, 5000000, 0, 0, 4250000]);
    await pumpApp(t, const ReportsScreen(), overrides: _over(repo));
    await _settle(t);
    expect(find.text('নভে'), findsOneWidget);
    expect(find.text('৳ ৪২.৫ হা'), findsOneWidget);
    expect(find.text('জুন'), findsOneWidget);
    expect(find.text('৳ ০'), findsNWidgets(4));
    await t.tap(find.text('১২ মাস'));
    await _settle(t);
    expect(find.text('ডিসে'), findsOneWidget);
  });

  test('monthRange crosses the year', () {
    expect(monthRange('2026-02', 3), ['2025-12', '2026-01', '2026-02']);
  });

  testWidgets('CSV is built for the chosen range and handed to the share sheet',
      (
    t,
  ) async {
    final shared = <(String, String)>[];
    final repo = FakeReportRepository(csv: 'date,type\n2026-11-01,expense\n');
    await pumpApp(
      t,
      const ReportsScreen(),
      overrides: _over(repo, shared: shared),
    );
    await _settle(t);
    await t.tap(find.text('১২ মাস'));
    await _settle(t);
    await t.tap(find.text('CSV নিন'));
    await _settle(t);
    expect(repo.csvRequests, [12]);
    expect(shared.single.$1, 'amar-poribar-2026-11-12.csv');
    expect(shared.single.$2, contains('2026-11-01,expense'));
  });

  testWidgets('a viewer sees category totals only', (t) async {
    await pumpApp(
      t,
      const ReportsScreen(),
      overrides: _over(FakeReportRepository(), role: FamilyRole.viewer),
    );
    await _settle(t);
    expect(find.text('বাজার'), findsOneWidget);
    expect(find.text('সদস্য'), findsNothing);
    expect(find.text('অ্যাকাউন্ট'), findsNothing);
    expect(find.text('CSV নিন'), findsNothing);
  });

  testWidgets('an empty month still renders', (t) async {
    final repo = FakeReportRepository(
      data: const ReportData(
        month: '2026-11',
        incomePaisa: 0,
        expensePaisa: 0,
        previousExpensePaisa: 0,
      ),
    );
    await pumpApp(t, const ReportsScreen(), overrides: _over(repo));
    await _settle(t);
    expect(find.text('এই মাসে এখনো কিছু লেখা হয়নি'), findsOneWidget);
    expect(find.text('৳ ০'), findsWidgets);
  });
}
