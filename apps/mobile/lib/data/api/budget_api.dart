import '../../domain/models/api/budget.dart';
import '../../domain/models/api/common.dart';
import 'api_transport.dart';

/// Budgets, festival budgets and recurring templates.
class BudgetApi {
  final ApiTransport _t;
  BudgetApi(this._t);

  /// This month's budgets with spend and 80%/100% level (or [month], `YYYY-MM`).
  Future<BudgetList> budgets(
    String familyId, {
    String? month,
  }) async =>
      BudgetList.fromJson(
        await _t.send(
          'GET',
          '/v1/families/$familyId/budgets${month == null ? '' : '?month=$month'}',
        ) as Map<String, dynamic>,
      );

  /// `PUT /budgets?month=` with `{budgets: [{categoryId, limitPaisa}]}` (Owner/Admin only).
  Future<void> setBudgets(
    String familyId,
    Map<String, dynamic> body, {
    String? month,
  }) async {
    await _t.send(
      'PUT',
      '/v1/families/$familyId/budgets${month == null ? '' : '?month=$month'}',
      body: body,
    );
  }

  Future<List<FestivalBudget>> festivalBudgets(String familyId) async =>
      decodeList(
        await _t.send('GET', '/v1/families/$familyId/festival-budgets'),
        FestivalBudget.fromJson,
      );

  /// `POST /festival-budgets` (Owner/Admin only).
  Future<FestivalBudget> createFestivalBudget(
    String familyId,
    Map<String, dynamic> body,
  ) async {
    final j = await _t.send(
      'POST',
      '/v1/families/$familyId/festival-budgets',
      body: body,
    ) as Map<String, dynamic>;
    return FestivalBudget.fromJson({'spentPaisa': 0, ...j});
  }

  Future<void> deleteFestivalBudget(String familyId, String id) async {
    await _t.send('DELETE', '/v1/families/$familyId/festival-budgets/$id');
  }

  Future<List<Recurring>> recurring(String familyId) async => decodeList(
        await _t.send('GET', '/v1/families/$familyId/recurring'),
        Recurring.fromJson,
      );

  /// Recurring templates as raw JSON (`name`, `startsOn`, `remindDaysBefore` included).
  Future<List<Map<String, dynamic>>> recurringRaw(String familyId) async =>
      decodeList(
        await _t.send('GET', '/v1/families/$familyId/recurring'),
        (j) => j,
      );

  Future<Map<String, dynamic>> createRecurring(
    String familyId,
    Map<String, dynamic> body,
  ) async =>
      await _t.send('POST', '/v1/families/$familyId/recurring', body: body)
          as Map<String, dynamic>;

  Future<void> updateRecurring(
    String familyId,
    String id,
    Map<String, dynamic> body,
  ) async {
    await _t.send('PATCH', '/v1/families/$familyId/recurring/$id', body: body);
  }

  /// `{month, drafts: [template + dueOn]}`: due this month and not yet confirmed or skipped.
  Future<List<Map<String, dynamic>>> recurringDrafts(
    String familyId,
    String month,
  ) async {
    final r = await _t.send(
      'GET',
      '/v1/families/$familyId/recurring/drafts?month=$month',
    ) as Map<String, dynamic>;
    return [
      for (final d in r['drafts'] as List<dynamic>) d as Map<String, dynamic>,
    ];
  }

  /// Records the month's draft as one transaction on the server (409 when already done).
  Future<void> confirmRecurring(
    String familyId,
    String id,
    String month,
  ) async {
    await _t.send(
      'POST',
      '/v1/families/$familyId/recurring/$id/confirm?month=$month',
    );
  }

  Future<void> skipRecurring(String familyId, String id, String month) async {
    await _t.send(
      'POST',
      '/v1/families/$familyId/recurring/$id/skip?month=$month',
    );
  }
}
