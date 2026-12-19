import '../../../data/api/report_api.dart';
import '../../../data/database/database.dart';
import '../../../data/database/local_store.dart';
import '../../transactions/data/transaction_repository.dart';
import '../../transactions/domain/txn_query.dart';
import '../../transactions/state/transactions_controller.dart'
    show buildTransactionsCsv;

/// One named total of a breakdown.
class ReportRow {
  const ReportRow(this.id, this.name, this.paisa);

  final String id;
  final String name;
  final int paisa;
}

/// The month summary of E5 (FR-REP-01/02). Rows are sorted largest first.
class ReportData {
  const ReportData({
    required this.month,
    required this.incomePaisa,
    required this.expensePaisa,
    required this.previousExpensePaisa,
    this.byCategory = const [],
    this.byMember = const [],
    this.byAccount = const [],
  });

  final String month;
  final int incomePaisa;
  final int expensePaisa;
  final int previousExpensePaisa;
  final List<ReportRow> byCategory;
  final List<ReportRow> byMember;
  final List<ReportRow> byAccount;

  int get leftPaisa => incomePaisa - expensePaisa;
}

/// One month of the trend; empty months are zero (AC-38).
class TrendPoint {
  const TrendPoint(this.month, this.totalPaisa);

  /// `YYYY-MM`.
  final String month;
  final int totalPaisa;
}

/// `YYYY-MM` moved by [delta] months.
String shiftReportMonth(String month, int delta) {
  final p = month.split('-');
  final index = int.parse(p[0]) * 12 + (int.parse(p[1]) - 1) + delta;
  return '${(index ~/ 12).toString().padLeft(4, '0')}-'
      '${(index % 12 + 1).toString().padLeft(2, '0')}';
}

/// The last [months] months ending at [endMonth], oldest first.
List<String> monthRange(String endMonth, int months) => [
      for (var i = months - 1; i >= 0; i--) shiftReportMonth(endMonth, -i),
    ];

/// Reports of the active family (FR-REP-01..04). Private entries of other members are never
/// part of any total (FR-REP-06).
abstract class ReportRepository {
  Future<ReportData> summary(String month);

  /// Totals of the last [months] (6 or 12) months ending at [endMonth], zeros included.
  Future<List<TrendPoint>> trend(String endMonth, int months);

  /// CSV of every entry in the last [months] months ending at [endMonth].
  Future<String> exportCsv(String endMonth, int months);
}

/// Online: `GET /reports/summary` and `/reports/trend`. Offline (or on any error): computed from
/// the local database with `viewerUserId` set, so only my own private entries are included.
class ApiReportRepository implements ReportRepository {
  ApiReportRepository(
    this._api,
    this._store,
    this._txns, {
    required this.familyId,
    required this.viewerUserId,
    required this.memberNames,
  });

  final ReportApi _api;
  final LocalStore _store;
  final TransactionRepository _txns;
  final String? Function() familyId;
  final String? Function() viewerUserId;
  final Future<Map<String, String>> Function() memberNames;

  @override
  Future<ReportData> summary(String month) async {
    final family = familyId();
    if (family == null) {
      return ReportData(
        month: month,
        incomePaisa: 0,
        expensePaisa: 0,
        previousExpensePaisa: 0,
      );
    }
    try {
      final s = await _api.summary(family, month: month);
      List<ReportRow> rows(Iterable<(String, String, int)> it) =>
          _sorted([for (final (id, n, p) in it) ReportRow(id, n, p)]);
      return ReportData(
        month: s.month,
        incomePaisa: s.incomePaisa,
        expensePaisa: s.expensePaisa,
        previousExpensePaisa: s.previous.expensePaisa,
        byCategory: rows(
          s.byCategory.map((c) => (c.categoryId ?? '', c.name, c.totalPaisa)),
        ),
        byMember: rows(s.byMember.map((c) => (c.id, c.name, c.totalPaisa))),
        byAccount: rows(s.byAccount.map((c) => (c.id, c.name, c.totalPaisa))),
      );
    } catch (_) {
      return _local(family, month);
    }
  }

  @override
  Future<List<TrendPoint>> trend(String endMonth, int months) async {
    final family = familyId();
    final range = monthRange(endMonth, months);
    if (family == null) return [for (final m in range) TrendPoint(m, 0)];
    try {
      final raw = await _api.trend(family, months);
      final byMonth = {for (final p in raw) p.month: p.totalPaisa};
      return [for (final m in range) TrendPoint(m, byMonth[m] ?? 0)];
    } catch (_) {
      return [
        for (final m in range) TrendPoint(m, _sum(await _expenses(family, m))),
      ];
    }
  }

  @override
  Future<String> exportCsv(String endMonth, int months) async {
    final family = familyId();
    final rows = <Transaction>[];
    if (family != null) {
      for (final m in monthRange(endMonth, months)) {
        rows.addAll(await _txns.watch(_query(family, m)).first);
      }
    }
    final cats = await _store.categories();
    final accs = await _store.accounts();
    return buildTransactionsCsv(
      rows,
      categories: {for (final c in cats) c.id: c.nameBn},
      accounts: {for (final a in accs) a.id: a.name},
      members: await memberNames(),
    );
  }

  TxnQuery _query(String family, String month, {String? type}) => TxnQuery(
        familyId: family,
        month: month,
        type: type,
        viewerUserId: viewerUserId(),
      );

  Future<List<Transaction>> _expenses(String family, String month) =>
      _txns.watch(_query(family, month, type: 'expense')).first;

  static int _sum(Iterable<Transaction> rows) =>
      rows.fold(0, (a, t) => a + t.amountPaisa + t.feePaisa);

  static List<ReportRow> _sorted(List<ReportRow> rows) =>
      rows..sort((a, b) => b.paisa.compareTo(a.paisa));

  Future<ReportData> _local(String family, String month) async {
    final expenses = await _expenses(family, month);
    final last = await _expenses(family, shiftReportMonth(month, -1));
    final income =
        await _txns.watch(_query(family, month, type: 'income')).first;
    final cats = {for (final c in await _store.categories()) c.id: c.nameBn};
    final accs = {for (final a in await _store.accounts()) a.id: a.name};
    final mems = await memberNames();

    List<ReportRow> group(
      String? Function(Transaction) key,
      Map<String, String> names,
    ) {
      final totals = <String, int>{};
      for (final t in expenses) {
        final k = key(t) ?? '';
        totals[k] = (totals[k] ?? 0) + t.amountPaisa + t.feePaisa;
      }
      return _sorted([
        for (final e in totals.entries)
          ReportRow(e.key, names[e.key] ?? '', e.value),
      ]);
    }

    return ReportData(
      month: month,
      incomePaisa: _sum(income),
      expensePaisa: _sum(expenses),
      previousExpensePaisa: _sum(last),
      byCategory: group((t) => t.categoryId, cats),
      byMember: group((t) => t.paidByUserId ?? t.createdBy, mems),
      byAccount: group((t) => t.accountId, accs),
    );
  }
}

/// In-memory reports for widget tests.
class FakeReportRepository implements ReportRepository {
  FakeReportRepository({
    ReportData? data,
    this.trendPaisa = const [],
    this.csv = 'date,type,amount_paisa,category,account,member,note\n',
  }) : data = data ?? sample();

  ReportData data;

  /// Totals of the trend, oldest first; shorter lists are padded with zeros at the start.
  List<int> trendPaisa;
  String csv;
  final List<int> csvRequests = [];

  /// The numbers of Reports.dc.html.
  static ReportData sample() => const ReportData(
        month: '2026-11',
        incomePaisa: 6500000,
        expensePaisa: 4250000,
        previousExpensePaisa: 3930000,
        byCategory: [
          ReportRow('c1', 'বাজার', 1680000),
          ReportRow('c2', 'ভাড়া', 1200000),
          ReportRow('c3', 'বিল', 520000),
          ReportRow('c4', 'যাতায়াত', 120000),
        ],
        byMember: [
          ReportRow('u1', 'আব্বু', 2500000),
          ReportRow('u2', 'আম্মু', 1750000),
        ],
        byAccount: [
          ReportRow('a1', 'নগদ', 2250000),
          ReportRow('a2', 'বিকাশ', 2000000),
        ],
      );

  @override
  Future<ReportData> summary(String month) async => data;

  @override
  Future<List<TrendPoint>> trend(String endMonth, int months) async {
    final range = monthRange(endMonth, months);
    final padded = [
      ...List.filled(
        months > trendPaisa.length ? months - trendPaisa.length : 0,
        0,
      ),
      ...trendPaisa.length > months
          ? trendPaisa.sublist(trendPaisa.length - months)
          : trendPaisa,
    ];
    return [for (var i = 0; i < months; i++) TrendPoint(range[i], padded[i])];
  }

  @override
  Future<String> exportCsv(String endMonth, int months) async {
    csvRequests.add(months);
    return csv;
  }
}
