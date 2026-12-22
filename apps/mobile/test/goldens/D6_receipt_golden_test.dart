// ignore_for_file: file_names
import 'package:amar_poribar/features/entry/state/entry_controller.dart';
import 'package:amar_poribar/features/receipt/data/fake_receipt_repository.dart';
import 'package:amar_poribar/features/receipt/data/receipt_image.dart';
import 'package:amar_poribar/features/receipt/state/receipt_controller.dart';
import 'package:amar_poribar/features/receipt/ui/receipt_screen.dart';
import 'package:amar_poribar/features/transactions/data/fake_transaction_repository.dart';

import '../features/transactions/add_expense_fixtures.dart';
import 'golden_config.dart';

class _Camera implements ReceiptImagePlatform {
  @override
  Future<String?> pick(ReceiptSource source) async => null;
  @override
  Future<String?> compress(
    String path, {
    required int quality,
    required int maxEdge,
  }) async =>
      null;
}

void main() {
  goldenScreen(
    'D6_receipt',
    const ReceiptScreen(),
    overrides: [
      ...addExpenseOverrides(FakeTransactionRepository()),
      receiptControllerProvider.overrideWith(
        (ref) =>
            ReceiptController(ref)..seed(FakeReceiptRepository.boardResult),
      ),
      receiptRepositoryProvider.overrideWithValue(FakeReceiptRepository()),
      receiptImagePlatformProvider.overrideWithValue(_Camera()),
      entryClockProvider.overrideWithValue(() => DateTime.utc(2026, 11, 10, 9)),
    ],
  );
}
