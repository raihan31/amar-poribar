import '../../../data/api/family_api.dart';
import '../../../data/database/local_store.dart';
import '../../../domain/models/api/me.dart';

/// Meta key holding the family the user last chose on this device (FR-FAM-04).
const kActiveFamilyKey = 'active_family';

/// What a card of the family switcher shows besides the name and role (F2).
class FamilyCounts {
  final int members;
  final int unreadChat;
  final int alerts;
  const FamilyCounts({this.members = 0, this.unreadChat = 0, this.alerts = 0});
}

/// The families of `GET /v1/me`.
class FamilyListRepository {
  final FamilyApi api;
  final LocalStore? store;
  FamilyListRepository(this.api, {this.store});

  Future<List<FamilyInfo>> list() => api.families();

  /// Counts per family from the local cache: members, and budgets of [month] that are
  /// `warning` or `exceeded` (open alerts). Unread chat is only known for the family the
  /// chat store currently holds, so [activeUnread] applies to [activeId] and others show 0.
  Future<Map<String, FamilyCounts>> counts(
    List<FamilyInfo> families, {
    required String month,
    String? activeId,
    int activeUnread = 0,
  }) async {
    final s = store;
    final out = <String, FamilyCounts>{};
    for (final f in families) {
      var members = 0;
      var alerts = 0;
      if (s != null) {
        members = (await s.watchMembers(f.id).first).length;
        alerts = (await s.watchBudgets(f.id, month).first)
            .where((b) => b.level != 'ok')
            .length;
      }
      out[f.id] = FamilyCounts(
        members: members,
        alerts: alerts,
        unreadChat: f.id == activeId ? activeUnread : 0,
      );
    }
    return out;
  }
}

/// The stored choice when the user is still a member of it, else the first family.
/// [families] must not be empty.
FamilyInfo chooseActiveFamily(List<FamilyInfo> families, String? storedId) {
  for (final f in families) {
    if (f.id == storedId) return f;
  }
  return families[0];
}
