import 'package:amar_poribar/domain/models/role.dart';
import 'package:amar_poribar/features/accounts/data/account_repository.dart';
import 'package:amar_poribar/features/accounts/state/account_providers.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';
import 'package:amar_poribar/features/home/state/home_providers.dart';
import 'package:amar_poribar/features/reports/data/remittance_repository.dart';
import 'package:amar_poribar/features/reports/data/report_repository.dart';
import 'package:amar_poribar/features/reports/state/report_providers.dart';
import 'package:amar_poribar/features/reports/ui/remit_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import '../../helpers/pump_app.dart';

List<Override> _over() => [
      remittanceRepositoryProvider
          .overrideWithValue(FakeRemittanceRepository()),
      reportRepositoryProvider.overrideWithValue(FakeReportRepository()),
      accountsProvider.overrideWith(
        (ref) => Stream.value(const [
          Account(id: 'a1', name: 'ক্যাশ', type: 'cash', balancePaisa: 845000),
          Account(id: 'a2', name: 'বিকাশ', type: 'mfs', balancePaisa: 1230000),
        ]),
      ),
      currentRoleProvider.overrideWithValue(FamilyRole.viewer),
      homeClockProvider.overrideWithValue(() => DateTime.utc(2026, 11, 9, 4)),
    ];

Future<void> _settle(WidgetTester t) async {
  await t.pump();
  await t.pump(const Duration(milliseconds: 50));
  await t.pump(const Duration(milliseconds: 50));
}

void main() {
  testWidgets('viewer sees the banner, the sums and no add button', (t) async {
    await pumpApp(t, const RemitScreen(), overrides: _over());
    await _settle(t);
    expect(
      find.text('আপনি শুধু দেখতে পারবেন। খরচ লেখা যাবে না'),
      findsOneWidget,
    );
    expect(find.text('৳ ৪০,০০০'), findsWidgets);
    expect(find.text('এর মধ্যে খরচ হয়েছে ৳ ৩৫,৬০০ (৮৯%)'), findsOneWidget);
    expect(find.text('বাজার'), findsOneWidget);
    expect(find.text('ক্যাশ'), findsOneWidget);
    expect(find.text('৳ ১২,৩০০'), findsOneWidget);
    expect(find.text('পরিবারকে কম্পন দিন'), findsOneWidget);
    expect(find.byType(FloatingActionButton), findsNothing);
    expect(find.byIcon(Icons.add), findsNothing);
    expect(find.byIcon(Icons.mic), findsNothing);
  });

  testWidgets('the buzz button opens /buzz', (t) async {
    final router = GoRouter(
      initialLocation: '/remit',
      routes: [
        GoRoute(path: '/remit', builder: (_, __) => const RemitScreen()),
        GoRoute(path: '/buzz', builder: (_, __) => const Text('BUZZ-PAGE')),
      ],
    );
    await pumpApp(t, const SizedBox(), overrides: _over(), router: router);
    await _settle(t);
    await t.tap(find.byKey(const Key('remit_buzz')));
    await _settle(t);
    expect(find.text('BUZZ-PAGE'), findsOneWidget);
  });
}
