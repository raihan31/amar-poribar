import '../../../data/api/api_exception.dart';
import '../../../data/api/budget_api.dart';
import '../../../domain/models/api/budget.dart' show FestivalBudget;

/// One festival budget to save. Dates are `YYYY-MM-DD`; the split is client advice and not stored
/// (T-MOB-57 contract: `{id,name,startsOn,endsOn,limitPaisa}`).
class FestivalInput {
  const FestivalInput({
    required this.name,
    required this.startsOn,
    required this.endsOn,
    required this.limitPaisa,
  });

  final String name;
  final String startsOn;
  final String endsOn;
  final int limitPaisa;

  Map<String, dynamic> toJson() => {
        'name': name,
        'startsOn': startsOn,
        'endsOn': endsOn,
        'limitPaisa': limitPaisa,
      };
}

/// `/festival-budgets` of the active family (FR-BUD-04).
abstract class FestivalRepository {
  Future<List<FestivalBudget>> list();

  /// Creates the budget. Throws when the server refuses or the phone is offline.
  Future<FestivalBudget> create(FestivalInput input);

  Future<void> delete(String id);
}

class ApiFestivalRepository implements FestivalRepository {
  ApiFestivalRepository(this._api, this._familyId);

  final BudgetApi _api;
  final String _familyId;

  @override
  Future<List<FestivalBudget>> list() => _api.festivalBudgets(_familyId);

  @override
  Future<FestivalBudget> create(FestivalInput input) =>
      _api.createFestivalBudget(_familyId, input.toJson());

  @override
  Future<void> delete(String id) => _api.deleteFestivalBudget(_familyId, id);
}

/// No family chosen yet: nothing can be saved.
class EmptyFestivalRepository implements FestivalRepository {
  const EmptyFestivalRepository();

  @override
  Future<List<FestivalBudget>> list() async => const [];

  @override
  Future<FestivalBudget> create(FestivalInput input) =>
      throw ApiException(0, 'no family');

  @override
  Future<void> delete(String id) async {}
}

/// In-memory repository for tests.
class FakeFestivalRepository implements FestivalRepository {
  FakeFestivalRepository({this.fail = false});

  final bool fail;
  final List<FestivalBudget> items = [];
  final List<FestivalInput> saved = [];

  @override
  Future<List<FestivalBudget>> list() async => List.of(items);

  @override
  Future<FestivalBudget> create(FestivalInput input) async {
    if (fail) throw ApiException(0, 'offline');
    saved.add(input);
    final f = FestivalBudget(
      id: 'fest-${items.length + 1}',
      name: input.name,
      limitPaisa: input.limitPaisa,
      spentPaisa: 0,
      startsOn: input.startsOn,
      endsOn: input.endsOn,
    );
    items.add(f);
    return f;
  }

  @override
  Future<void> delete(String id) async => items.removeWhere((f) => f.id == id);
}
