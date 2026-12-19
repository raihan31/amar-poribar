import '../../../data/api/report_api.dart';
import 'report_repository.dart';

/// One month of remittance received against spending (BR-13).
class RemitMonth {
  const RemitMonth(this.month, this.remittancePaisa, this.expensePaisa);

  /// `YYYY-MM`.
  final String month;
  final int remittancePaisa;
  final int expensePaisa;
}

/// Remittance view of the family (FR-FAM-05, FR-REP-05): totals only, never single entries.
abstract class RemittanceRepository {
  /// Months from [from] to [to] (`YYYY-MM`), oldest first, empty months included as zeros.
  Future<List<RemitMonth>> months({required String from, required String to});
}

/// `GET /reports/remittances?from&to`.
class ApiRemittanceRepository implements RemittanceRepository {
  ApiRemittanceRepository(this._api, this.familyId);

  final ReportApi _api;
  final String? Function() familyId;

  @override
  Future<List<RemitMonth>> months({
    required String from,
    required String to,
  }) async {
    final family = familyId();
    if (family == null) return _zeros(from, to);
    final raw = await _api.remittances(family, from: from, to: to);
    final by = {for (final e in raw) e.month: e};
    return [
      for (final m in _range(from, to))
        RemitMonth(m, by[m]?.remittancePaisa ?? 0, by[m]?.expensePaisa ?? 0),
    ];
  }

  static List<String> _range(String from, String to) {
    final out = <String>[];
    var m = from;
    while (m.compareTo(to) <= 0 && out.length < 24) {
      out.add(m);
      m = shiftReportMonth(m, 1);
    }
    return out;
  }

  static List<RemitMonth> _zeros(String from, String to) => [
        for (final m in _range(from, to)) RemitMonth(m, 0, 0),
      ];
}

/// In-memory remittances for widget tests: the numbers of Remit.dc.html.
class FakeRemittanceRepository implements RemittanceRepository {
  FakeRemittanceRepository({List<RemitMonth>? data}) : data = data ?? sample();

  List<RemitMonth> data;

  static List<RemitMonth> sample() => const [
        RemitMonth('2026-06', 3500000, 3300000),
        RemitMonth('2026-07', 3800000, 3600000),
        RemitMonth('2026-08', 4000000, 3900000),
        RemitMonth('2026-09', 4000000, 3700000),
        RemitMonth('2026-10', 4000000, 3800000),
        RemitMonth('2026-11', 4000000, 3560000),
      ];

  @override
  Future<List<RemitMonth>> months({
    required String from,
    required String to,
  }) async =>
      [
        for (final m in data)
          if (m.month.compareTo(from) >= 0 && m.month.compareTo(to) <= 0) m,
      ];
}
