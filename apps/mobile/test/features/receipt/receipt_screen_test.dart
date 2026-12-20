import 'dart:io';

import 'package:amar_poribar/features/entry/state/entry_controller.dart';
import 'package:amar_poribar/features/receipt/data/fake_receipt_repository.dart';
import 'package:amar_poribar/features/receipt/data/receipt_image.dart';
import 'package:amar_poribar/features/receipt/data/receipt_repository.dart';
import 'package:amar_poribar/features/receipt/state/receipt_controller.dart';
import 'package:amar_poribar/features/receipt/ui/receipt_screen.dart';
import 'package:amar_poribar/features/transactions/data/fake_transaction_repository.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/pump_app.dart';
import '../transactions/add_expense_fixtures.dart';

/// Pretends to be the camera and the JPEG encoder. [sizes] are the bytes written per quality
/// step, in order.
class FakeImagePlatform implements ReceiptImagePlatform {
  FakeImagePlatform(this.dir, {this.sizes = const [1000]});

  final Directory dir;
  final List<int> sizes;
  final List<int> qualities = [];

  @override
  Future<String?> pick(ReceiptSource source) async {
    final f = File('${dir.path}/photo.jpg')..writeAsBytesSync([1, 2, 3]);
    return f.path;
  }

  @override
  Future<String?> compress(
    String path, {
    required int quality,
    required int maxEdge,
  }) async {
    final n = qualities.length;
    qualities.add(quality);
    final size = sizes[n < sizes.length ? n : sizes.length - 1];
    final f = File('${dir.path}/out_$n.jpg')
      ..writeAsBytesSync(List.filled(size, 7));
    return f.path;
  }
}

List<Override> _overrides(
  FakeTransactionRepository txns,
  FakeReceiptRepository receipts,
  ReceiptImagePlatform platform,
) =>
    [
      ...addExpenseOverrides(txns),
      receiptRepositoryProvider.overrideWithValue(receipts),
      receiptImagePlatformProvider.overrideWithValue(platform),
      entryAfterSaveProvider.overrideWithValue(() async {}),
      entryClockProvider.overrideWithValue(() => DateTime.utc(2026, 11, 10, 9)),
    ];

Future<Directory> _tmp() async {
  final d = Directory.systemTemp.createTempSync('receipt_test');
  addTearDown(() => d.deleteSync(recursive: true));
  return d;
}

const _threeLines = ReceiptResult(
  lines: [
    ReceiptLine(text: 'চাল', amountPaisa: 32000, categoryKey: 'bazaar'),
    ReceiptLine(text: 'নাপা', amountPaisa: 23000, categoryKey: 'medical'),
    ReceiptLine(text: 'বাস', amountPaisa: 5000, categoryKey: 'transport'),
  ],
  totalPaisa: 60000,
);

Future<void> _scan(WidgetTester t) async {
  await t.runAsync(() async {
    await t.tap(find.byKey(const Key('receipt_camera')));
    await Future<void>.delayed(const Duration(milliseconds: 50));
  });
  await t.pumpAndSettle();
}

void main() {
  testWidgets('shows the memo grouped by category with the total', (t) async {
    final dir = await _tmp();
    await pumpApp(
      t,
      const ReceiptScreen(),
      overrides: _overrides(
        FakeTransactionRepository(),
        FakeReceiptRepository(),
        FakeImagePlatform(dir),
      ),
    );
    await _scan(t);

    expect(find.text('২টি খাতে ভাগ হয়েছে'), findsOneWidget);
    expect(find.text('৳ ৬২০'), findsOneWidget);
    expect(find.text('৳ ২৩০'), findsOneWidget);
    expect(find.text('৳ ৮৫০'), findsOneWidget);
    expect(find.text('চাল ২ কেজি, ডাল, তেল'), findsOneWidget);
  });

  testWidgets('client split: three lines sum to the memo total', (t) async {
    final dir = await _tmp();
    final txns = FakeTransactionRepository();
    await pumpApp(
      t,
      const ReceiptScreen(),
      overrides: _overrides(
        txns,
        FakeReceiptRepository(result: _threeLines),
        FakeImagePlatform(dir),
      ),
    );
    await _scan(t);
    await t.tap(find.byKey(const Key('receipt_save')));
    await t.pumpAndSettle();

    expect(txns.rows, hasLength(3));
    final groupIds = txns.rows.map((r) => r.splitGroupId).toSet();
    expect(groupIds, hasLength(1));
    expect(groupIds.single, isNotNull);
    expect(txns.rows.fold<int>(0, (a, r) => a + r.amountPaisa), 60000);
    expect(txns.rows.every((r) => r.source == 'receipt'), isTrue);
  });

  testWidgets('one category saves one plain entry without a split group',
      (t) async {
    final dir = await _tmp();
    final txns = FakeTransactionRepository();
    await pumpApp(
      t,
      const ReceiptScreen(),
      overrides: _overrides(
        txns,
        FakeReceiptRepository(
          result: const ReceiptResult(
            lines: [
              ReceiptLine(
                text: 'চাল',
                amountPaisa: 30000,
                categoryKey: 'bazaar',
              ),
              ReceiptLine(
                text: 'ডাল',
                amountPaisa: 10000,
                categoryKey: 'bazaar',
              ),
            ],
            totalPaisa: 40000,
          ),
        ),
        FakeImagePlatform(dir),
      ),
    );
    await _scan(t);
    await t.tap(find.byKey(const Key('receipt_save')));
    await t.pumpAndSettle();

    expect(txns.rows, hasLength(1));
    expect(txns.rows.single.splitGroupId, isNull);
    expect(txns.rows.single.amountPaisa, 40000);
  });

  testWidgets('a sum that differs from the total blocks save', (t) async {
    final dir = await _tmp();
    final txns = FakeTransactionRepository();
    await pumpApp(
      t,
      const ReceiptScreen(),
      overrides: _overrides(
        txns,
        FakeReceiptRepository(
          result: const ReceiptResult(
            lines: [
              ReceiptLine(
                text: 'চাল',
                amountPaisa: 30000,
                categoryKey: 'bazaar',
              ),
              ReceiptLine(
                text: 'নাপা',
                amountPaisa: 10000,
                categoryKey: 'medical',
              ),
            ],
            totalPaisa: 45000,
          ),
        ),
        FakeImagePlatform(dir),
      ),
    );
    await _scan(t);

    expect(find.byKey(const Key('receipt_mismatch')), findsOneWidget);
    await t.tap(find.byKey(const Key('receipt_save')));
    await t.pumpAndSettle();
    expect(txns.rows, isEmpty);

    // Fix the amount of the second row: 40000 -> 150 taka makes 45000.
    await t.tap(find.byKey(const Key('receipt_amount_medical')));
    await t.pumpAndSettle();
    await t.enterText(find.byKey(const Key('receipt_amount_field')), '150');
    await t.tap(find.byKey(const Key('receipt_amount_ok')));
    await t.pumpAndSettle();
    await t.tap(find.byKey(const Key('receipt_save')));
    await t.pumpAndSettle();
    expect(txns.rows, hasLength(2));
    expect(txns.rows.fold<int>(0, (a, r) => a + r.amountPaisa), 45000);
  });

  testWidgets('attach toggle uploads once, and not when switched off',
      (t) async {
    final dir = await _tmp();
    final receipts = FakeReceiptRepository(result: _threeLines);
    await pumpApp(
      t,
      const ReceiptScreen(),
      overrides: _overrides(
        FakeTransactionRepository(),
        receipts,
        FakeImagePlatform(dir),
      ),
    );
    await _scan(t);
    await t.tap(find.byKey(const Key('receipt_save')));
    await t.pumpAndSettle();
    expect(receipts.attached, hasLength(1));

    final off = FakeReceiptRepository(result: _threeLines);
    await pumpApp(
      t,
      const ReceiptScreen(),
      overrides: _overrides(
        FakeTransactionRepository(),
        off,
        FakeImagePlatform(dir),
      ),
    );
    await _scan(t);
    await t.ensureVisible(find.byKey(const Key('receipt_attach')));
    await t.tap(find.byKey(const Key('receipt_attach')));
    await t.pumpAndSettle();
    await t.tap(find.byKey(const Key('receipt_save')));
    await t.pumpAndSettle();
    expect(off.attached, isEmpty);
  });

  testWidgets('offline keeps the photo and says so', (t) async {
    final dir = await _tmp();
    final receipts = FakeReceiptRepository(offline: true);
    await pumpApp(
      t,
      const ReceiptScreen(),
      overrides: _overrides(
        FakeTransactionRepository(),
        receipts,
        FakeImagePlatform(dir),
      ),
    );
    await _scan(t);
    expect(receipts.queued, hasLength(1));
    expect(
      find.text('ইন্টারনেট নেই। ছবি রেখে দিয়েছি, পরে পড়ে দেখাব।'),
      findsOneWidget,
    );
  });

  testWidgets('quota exhausted shows the limit note', (t) async {
    final dir = await _tmp();
    await pumpApp(
      t,
      const ReceiptScreen(),
      overrides: _overrides(
        FakeTransactionRepository(),
        FakeReceiptRepository(quota: true),
        FakeImagePlatform(dir),
      ),
    );
    await _scan(t);
    expect(find.text('আজকের এআই সীমা শেষ। হাতে লিখে রাখুন।'), findsOneWidget);
  });

  group('compressReceipt', () {
    test('steps quality 80 -> 50 until the photo fits', () async {
      final dir = await _tmp();
      final p = FakeImagePlatform(dir, sizes: [400000, 350000, 250000]);
      final out = await compressReceipt(File('${dir.path}/in.jpg'), p);
      expect(p.qualities, [80, 70, 60]);
      expect(out.lengthSync(), lessThanOrEqualTo(receiptMaxBytes));
    });

    test('rejects a result over 300 KB at the last step', () async {
      final dir = await _tmp();
      final p = FakeImagePlatform(dir, sizes: [500000]);
      await expectLater(
        compressReceipt(File('${dir.path}/in.jpg'), p),
        throwsA(isA<ReceiptTooLarge>()),
      );
      expect(p.qualities, [80, 70, 60, 50]);
    });
  });
}
