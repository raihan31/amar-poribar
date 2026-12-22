import 'dart:io';

import '../../../data/api/api_exception.dart';
import '../../entry/data/entry_repository.dart'
    show QueuedOffline, QuotaExceeded;
import 'receipt_repository.dart';

/// In-memory receipt repository: the board's memo (বাজার ৳৬২০, ওষুধ ৳২৩০).
class FakeReceiptRepository implements ReceiptRepository {
  FakeReceiptRepository({
    ReceiptResult? result,
    this.offline = false,
    this.quota = false,
  }) : result = result ?? boardResult;

  static const boardResult = ReceiptResult(
    lines: [
      ReceiptLine(
        text: 'চাল ২ কেজি',
        amountPaisa: 32000,
        categoryKey: 'bazaar',
      ),
      ReceiptLine(text: 'ডাল', amountPaisa: 15000, categoryKey: 'bazaar'),
      ReceiptLine(text: 'তেল', amountPaisa: 15000, categoryKey: 'bazaar'),
      ReceiptLine(text: 'নাপা', amountPaisa: 23000, categoryKey: 'medical'),
    ],
    totalPaisa: 85000,
    confidence: 0.92,
  );

  final ReceiptResult result;
  final bool offline;
  final bool quota;

  int parseCalls = 0;
  final List<String> queued = [];
  final List<(String txnId, String path)> attached = [];

  @override
  Future<ReceiptResult> parse(File compressedJpeg) async {
    parseCalls++;
    if (offline) {
      queued.add(compressedJpeg.path);
      throw const QueuedOffline();
    }
    if (quota) throw const QuotaExceeded();
    return result;
  }

  @override
  Future<String> attach(String txnId, File file) async {
    if (offline) throw ApiException(0, 'offline');
    attached.add((txnId, file.path));
    return 'key-$txnId';
  }

  @override
  Future<int> processQueued() async => 0;

  @override
  Future<({ReceiptResult result, File file})?> readyResult(
    String pendingId,
  ) async =>
      null;

  @override
  Future<void> discardQueued(String pendingId) async {}
}
