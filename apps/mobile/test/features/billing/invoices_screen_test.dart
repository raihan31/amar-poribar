import 'package:amar_poribar/features/billing/data/billing_repository.dart';
import 'package:amar_poribar/features/billing/state/billing_providers.dart';
import 'package:amar_poribar/features/billing/ui/invoices_screen.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/pump_app.dart';

void main() {
  testWidgets('lists invoices with words, not colour', (t) async {
    final repo = FakeBillingRepository(
      invoiceList: const [
        Invoice(
          id: 'i1',
          planCode: 'plus',
          amountPaisa: 9900,
          status: 'paid',
          issuedAt: '2026-11-09T04:00:00Z',
        ),
        Invoice(
          id: 'i2',
          planCode: 'plus',
          amountPaisa: 9900,
          status: 'pending',
          issuedAt: '2026-12-09T04:00:00Z',
        ),
      ],
    );
    await pumpApp(
      t,
      const InvoicesScreen(),
      overrides: [billingRepositoryProvider.overrideWithValue(repo)],
    );
    await t.pump();
    await t.pump(const Duration(milliseconds: 50));
    expect(find.text('বিলের তালিকা'), findsOneWidget);
    expect(find.text('৳ ৯৯'), findsNWidgets(2));
    expect(find.text('✓ শোধ হয়েছে'), findsOneWidget);
    expect(find.text('বাকি আছে'), findsOneWidget);
  });

  testWidgets('empty list says so', (t) async {
    await pumpApp(t, const InvoicesScreen());
    await t.pump();
    await t.pump(const Duration(milliseconds: 50));
    expect(find.text('এখনো কোনো বিল নেই।'), findsOneWidget);
  });
}
