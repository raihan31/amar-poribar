import '../../domain/models/api/report.dart';
import 'api_transport.dart';

class ReportApi {
  final ApiTransport _t;
  ReportApi(this._t);

  Future<ReportSummary> summary(String familyId, {String? month}) async =>
      ReportSummary.fromJson(
        await _t.send(
          'GET',
          '/v1/families/$familyId/reports/summary${month == null ? '' : '?month=$month'}',
        ) as Map<String, dynamic>,
      );

  /// `GET /reports/trend?months=6|12`: `[{month, totalPaisa, byCategory?}]` (or `{items: [...]}`).
  Future<List<TrendEntry>> trend(String familyId, int months) async {
    final raw = await _t.send(
      'GET',
      '/v1/families/$familyId/reports/trend?months=$months',
    );
    final list = raw is Map ? raw['items'] ?? raw['data'] : raw;
    return [
      for (final e in (list as List).cast<Map<String, dynamic>>())
        TrendEntry(e['month'] as String, (e['totalPaisa'] as num).toInt()),
    ];
  }
}

/// One month of `GET /reports/trend`.
class TrendEntry {
  const TrendEntry(this.month, this.totalPaisa);

  final String month;
  final int totalPaisa;
}
