import 'package:drift/drift.dart' show Value;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../data/api/api_providers.dart';
import '../../../data/api/ledger_api.dart';
import '../../../data/database/database.dart';
import '../../../data/database/local_store.dart';
import '../../../presentation/providers/providers.dart';
import '../../family/state/active_family.dart';

/// Category changes of the active family (FR-CAT-02): add, rename, hide and choose an icon.
/// There is no delete in P2. Every change refreshes the `CachedCategories` copy, so the pickers
/// (A4, D4) read the new state after the caller invalidates `addCategoriesProvider`.
abstract class CategoryRepository {
  /// `POST /v1/families/:id/categories`. [kind] is `expense` or `income`.
  Future<void> create({
    required String kind,
    required String nameBn,
    required String nameEn,
    String? icon,
  });

  /// `PATCH /v1/families/:id/categories/:categoryId`; only the given fields are sent.
  Future<void> update(
    String id, {
    String? nameBn,
    String? nameEn,
    String? icon,
    bool? isHidden,
  });
}

Map<String, dynamic> categoryPatchBody({
  String? nameBn,
  String? nameEn,
  String? icon,
  bool? isHidden,
}) =>
    {
      if (nameBn != null) 'nameBn': nameBn,
      if (nameEn != null) 'nameEn': nameEn,
      if (icon != null) 'icon': icon,
      if (isHidden != null) 'isHidden': isHidden,
    };

/// The API plus the local cache.
class ApiCategoryRepository implements CategoryRepository {
  ApiCategoryRepository(this._api, this._store, this._familyId);

  final LedgerApi _api;
  final LocalStore _store;
  final String _familyId;

  Future<void> _refresh() async {
    final rows = await _api.categories(_familyId);
    await _store.replaceCategories([for (final c in rows) c.toJson()]);
  }

  @override
  Future<void> create({
    required String kind,
    required String nameBn,
    required String nameEn,
    String? icon,
  }) async {
    await _api.createCategory(_familyId, {
      'kind': kind,
      'nameBn': nameBn,
      'nameEn': nameEn,
      if (icon != null) 'icon': icon,
    });
    await _refresh();
  }

  @override
  Future<void> update(
    String id, {
    String? nameBn,
    String? nameEn,
    String? icon,
    bool? isHidden,
  }) async {
    await _api.updateCategory(
      _familyId,
      id,
      categoryPatchBody(
        nameBn: nameBn,
        nameEn: nameEn,
        icon: icon,
        isHidden: isHidden,
      ),
    );
    await _refresh();
  }
}

/// No family chosen yet: nothing can change.
class EmptyCategoryRepository implements CategoryRepository {
  const EmptyCategoryRepository();

  @override
  Future<void> create({
    required String kind,
    required String nameBn,
    required String nameEn,
    String? icon,
  }) async {}

  @override
  Future<void> update(
    String id, {
    String? nameBn,
    String? nameEn,
    String? icon,
    bool? isHidden,
  }) async {}
}

/// In-memory repository for tests and for working before the backend answers. [rows] is the
/// current list; tests feed it to `addCategoriesProvider`.
class FakeCategoryRepository implements CategoryRepository {
  FakeCategoryRepository(List<CachedCategory> rows) : rows = [...rows];

  List<CachedCategory> rows;
  final List<Map<String, dynamic>> calls = [];
  bool failNext = false;
  int _n = 0;

  void _check() {
    if (failNext) {
      failNext = false;
      throw Exception('offline');
    }
  }

  @override
  Future<void> create({
    required String kind,
    required String nameBn,
    required String nameEn,
    String? icon,
  }) async {
    _check();
    calls.add({
      'op': 'create',
      'kind': kind,
      'nameBn': nameBn,
      'nameEn': nameEn,
      'icon': icon,
    });
    rows = [
      ...rows,
      CachedCategory(
        id: 'new-${_n++}',
        key: 'custom_$_n',
        kind: kind,
        nameEn: nameEn,
        nameBn: nameBn,
        icon: icon,
        isHidden: false,
      ),
    ];
  }

  @override
  Future<void> update(
    String id, {
    String? nameBn,
    String? nameEn,
    String? icon,
    bool? isHidden,
  }) async {
    _check();
    calls.add({
      'op': 'update',
      'id': id,
      ...categoryPatchBody(
        nameBn: nameBn,
        nameEn: nameEn,
        icon: icon,
        isHidden: isHidden,
      ),
    });
    rows = [
      for (final c in rows)
        if (c.id == id)
          c.copyWith(
            nameBn: nameBn ?? c.nameBn,
            nameEn: nameEn ?? c.nameEn,
            icon: Value(icon ?? c.icon),
            isHidden: isHidden ?? c.isHidden,
          )
        else
          c,
    ];
  }
}

/// The real repository; tests override it with [FakeCategoryRepository].
final categoryRepositoryProvider = Provider<CategoryRepository>((ref) {
  final family = ref.watch(activeFamilyProvider);
  if (family == null) return const EmptyCategoryRepository();
  return ApiCategoryRepository(
    ref.watch(ledgerApiProvider),
    ref.watch(localStoreProvider),
    family.id,
  );
});
