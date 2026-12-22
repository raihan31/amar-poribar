import '../../domain/models/api/common.dart';
import '../../domain/models/api/ledger.dart';
import 'api_transport.dart';

class LedgerApi {
  final ApiTransport _t;
  LedgerApi(this._t);

  Future<List<ApiCategory>> categories(String familyId) async => decodeList(
        await _t.send('GET', '/v1/families/$familyId/categories'),
        ApiCategory.fromJson,
      );

  /// `POST /categories` (Owner/Admin): `{kind, nameBn, nameEn, icon?}`.
  Future<ApiCategory> createCategory(
    String familyId,
    Map<String, dynamic> body,
  ) async =>
      ApiCategory.fromJson(
        await _t.send('POST', '/v1/families/$familyId/categories', body: body)
            as Map<String, dynamic>,
      );

  /// `PATCH /categories/:id` (Owner/Admin): any of `nameBn`, `nameEn`, `icon`, `isHidden`.
  Future<ApiCategory> updateCategory(
    String familyId,
    String categoryId,
    Map<String, dynamic> body,
  ) async =>
      ApiCategory.fromJson(
        await _t.send(
          'PATCH',
          '/v1/families/$familyId/categories/$categoryId',
          body: body,
        ) as Map<String, dynamic>,
      );

  Future<List<ApiAccount>> accounts(String familyId) async => decodeList(
        await _t.send('GET', '/v1/families/$familyId/accounts'),
        ApiAccount.fromJson,
      );

  /// Accounts as the server sends them, including `balancePaisa` (the typed model drops it).
  Future<List<Map<String, dynamic>>> accountMaps(String familyId) async => [
        for (final a in await _t.send('GET', '/v1/families/$familyId/accounts')
            as List<dynamic>)
          (a as Map).cast<String, dynamic>(),
      ];

  Future<ApiAccount> createAccount(
    String familyId,
    Map<String, dynamic> body,
  ) async =>
      ApiAccount.fromJson(
        await _t.send('POST', '/v1/families/$familyId/accounts', body: body)
            as Map<String, dynamic>,
      );

  /// `PATCH /accounts/:id` (Owner/Admin): rename, change owner or opening balance, archive.
  Future<ApiAccount> updateAccount(
    String familyId,
    String accountId,
    Map<String, dynamic> body,
  ) async =>
      ApiAccount.fromJson(
        await _t.send(
          'PATCH',
          '/v1/families/$familyId/accounts/$accountId',
          body: body,
        ) as Map<String, dynamic>,
      );

  Future<List<ApiTransaction>> transactions(
    String familyId, {
    int? limit,
  }) async =>
      decodeList(
        await _t.send(
          'GET',
          '/v1/families/$familyId/transactions${limit == null ? '' : '?limit=$limit'}',
        ),
        ApiTransaction.fromJson,
      );

  Future<ApiTransaction> createTransaction(
    String familyId,
    Map<String, dynamic> body,
  ) async =>
      ApiTransaction.fromJson(
        await _t.send(
          'POST',
          '/v1/families/$familyId/transactions',
          body: body,
        ) as Map<String, dynamic>,
      );

  Future<ApiTransaction> updateTransaction(
    String familyId,
    String txnId,
    Map<String, dynamic> patch,
  ) async =>
      ApiTransaction.fromJson(
        await _t.send(
          'PATCH',
          '/v1/families/$familyId/transactions/$txnId',
          body: patch,
        ) as Map<String, dynamic>,
      );

  Future<void> deleteTransaction(String familyId, String txnId) async {
    await _t.send('DELETE', '/v1/families/$familyId/transactions/$txnId');
  }
}
