import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;

import '../../../data/api/api_exception.dart';
import '../../../data/api/api_transport.dart';
import '../../../data/database/local_store.dart';
import '../../entry/data/entry_repository.dart'
    show AiUnavailable, QueuedOffline, QuotaExceeded;

/// One line of a memo: the words, the amount in paisa and, when the AI had a guess, a category.
class ReceiptLine {
  const ReceiptLine({
    required this.text,
    required this.amountPaisa,
    this.categoryKey,
  });

  final String text;
  final int amountPaisa;
  final String? categoryKey;

  ReceiptLine copyWith({int? amountPaisa, String? categoryKey}) => ReceiptLine(
        text: text,
        amountPaisa: amountPaisa ?? this.amountPaisa,
        categoryKey: categoryKey ?? this.categoryKey,
      );

  Map<String, dynamic> toJson() => {
        'text': text,
        'amountPaisa': amountPaisa,
        if (categoryKey != null) 'categoryKey': categoryKey,
      };

  factory ReceiptLine.fromJson(Map<String, dynamic> j) => ReceiptLine(
        text: (j['text'] ?? '') as String,
        amountPaisa: (j['amountPaisa'] as num).toInt(),
        categoryKey: j['categoryKey'] as String?,
      );
}

/// `{lines:[{text,amountPaisa,categoryKey?}], totalPaisa, confidence}` (T-MOB-60 contract).
class ReceiptResult {
  const ReceiptResult({
    required this.lines,
    required this.totalPaisa,
    this.confidence = 1,
  });

  final List<ReceiptLine> lines;
  final int totalPaisa;
  final double confidence;

  Map<String, dynamic> toJson() => {
        'lines': [for (final l in lines) l.toJson()],
        'totalPaisa': totalPaisa,
        'confidence': confidence,
      };

  /// Reads the contract shape, or the server's `ParseResponse` (`{drafts:[...]}`), whose
  /// drafts become one line each.
  factory ReceiptResult.fromJson(Map<String, dynamic> j) {
    final List<ReceiptLine> lines;
    var confidence = (j['confidence'] as num?)?.toDouble() ?? 1.0;
    if (j['lines'] is List) {
      lines = [
        for (final l in j['lines'] as List)
          ReceiptLine.fromJson(l as Map<String, dynamic>),
      ];
    } else {
      final drafts =
          (j['drafts'] as List? ?? const []).cast<Map<String, dynamic>>();
      lines = [
        for (final d in drafts)
          ReceiptLine(
            text: (d['note'] ?? '') as String,
            amountPaisa: (d['amountPaisa'] as num).toInt(),
            categoryKey: d['categoryKey'] as String?,
          ),
      ];
      if (drafts.isNotEmpty) {
        confidence = drafts
            .map((d) => (d['confidence'] as num?)?.toDouble() ?? 1.0)
            .reduce((a, b) => a < b ? a : b);
      }
    }
    final sum = lines.fold<int>(0, (a, l) => a + l.amountPaisa);
    return ReceiptResult(
      lines: lines,
      totalPaisa: (j['totalPaisa'] as num?)?.toInt() ?? sum,
      confidence: confidence,
    );
  }
}

abstract class ReceiptRepository {
  /// Reads a compressed photo. Throws [QuotaExceeded], [QueuedOffline] (the photo was kept for
  /// later) or [AiUnavailable].
  Future<ReceiptResult> parse(File compressedJpeg);

  /// Uploads [file] as the picture of transaction [txnId]; returns the storage key.
  Future<String> attach(String txnId, File file);

  /// Parses photos kept while offline; returns how many were read.
  Future<int> processQueued();

  /// The parsed result of a queued photo, with its file, or null.
  Future<({ReceiptResult result, File file})?> readyResult(String pendingId);

  /// Forgets a queued photo.
  Future<void> discardQueued(String pendingId);
}

typedef RemoteReceipt = Future<Map<String, dynamic>> Function(
  String mediaType,
  String imageBase64,
);
typedef RemoteAttach = Future<String> Function(String txnId, File file);

/// Real repository: `POST /ai/receipt` with base64, and presign + `PUT` + confirm for the
/// attachment. Offline, the photo goes to `PendingEntries` with `source: receipt` and its local
/// path in `rawText` (T-MOB-60 step 5).
class ApiReceiptRepository implements ReceiptRepository {
  ApiReceiptRepository({
    required this.remote,
    required this.store,
    required this.attachRemote,
  });

  final RemoteReceipt remote;
  final LocalStore store;
  final RemoteAttach attachRemote;

  Future<ReceiptResult> _call(File f) async {
    final bytes = await f.readAsBytes();
    final json = await remote('image/jpeg', base64Encode(bytes));
    return ReceiptResult.fromJson(json);
  }

  @override
  Future<ReceiptResult> parse(File compressedJpeg) async {
    try {
      return await _call(compressedJpeg);
    } on ApiException catch (e) {
      if (e.status == 0) {
        await store.queueText(compressedJpeg.path, source: 'receipt');
        throw const QueuedOffline();
      }
      if (e.code == 'ai_quota') throw const QuotaExceeded();
      if (e.code == 'ai_unavailable') throw const AiUnavailable();
      rethrow;
    }
  }

  @override
  Future<String> attach(String txnId, File file) => attachRemote(txnId, file);

  @override
  Future<int> processQueued() async {
    var handled = 0;
    for (final item in await store.pending()) {
      if (item.source != 'receipt' || item.status != 'queued') continue;
      try {
        final r = await _call(File(item.rawText));
        await store.markParsed(item.id, [r.toJson()]);
        handled++;
      } on ApiException catch (e) {
        if (e.status == 0) break;
        if (e.isUnauthorized) rethrow;
        await store.markFailed(item.id, e.message);
        handled++;
      } on FileSystemException {
        await store.markFailed(item.id, 'photo missing');
      }
    }
    return handled;
  }

  @override
  Future<({ReceiptResult result, File file})?> readyResult(
    String pendingId,
  ) async {
    for (final p in await store.pending()) {
      if (p.id == pendingId && p.status == 'ready' && p.draftJson != null) {
        return (
          result: ReceiptResult.fromJson(
            jsonDecode(p.draftJson!) as Map<String, dynamic>,
          ),
          file: File(p.rawText),
        );
      }
    }
    return null;
  }

  @override
  Future<void> discardQueued(String pendingId) async {
    for (final p in await store.pending()) {
      if (p.id == pendingId && p.source == 'receipt') {
        try {
          await File(p.rawText).delete();
        } on FileSystemException {
          // Already gone.
        }
      }
    }
    await store.deletePending(pendingId);
  }
}

/// Presign (`POST /transactions/:id/attachment`), `PUT` the bytes, confirm (`…/confirm`).
Future<String> attachViaApi(
  ApiTransport t,
  http.Client client,
  String familyId,
  String txnId,
  File file,
) async {
  final bytes = await file.readAsBytes();
  final base = '/v1/families/$familyId/transactions/$txnId/attachment';
  final p = await t.send(
    'POST',
    base,
    body: {'contentType': 'image/jpeg', 'bytes': bytes.length},
  ) as Map<String, dynamic>;
  final res = await client.put(
    Uri.parse(p['uploadUrl'] as String),
    headers: {
      for (final e in (p['headers'] as Map? ?? const {}).entries)
        e.key as String: e.value as String,
    },
    body: bytes,
  );
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw ApiException(
      503,
      'Upload failed (${res.statusCode})',
      code: 'upload_failed',
    );
  }
  final key = p['key'] as String;
  await t.send('POST', '$base/confirm', body: {'key': key});
  return key;
}
