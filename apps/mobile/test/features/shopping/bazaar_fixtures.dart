import 'package:amar_poribar/domain/models/member.dart';
import 'package:amar_poribar/domain/models/role.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';
import 'package:amar_poribar/features/shopping/state/shopping_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Board: Bazaar.dc.html. Two bought lines (৳ 610) and two to buy (about ৳ 2,980).
ShoppingItem bazaarItem(
  String id,
  String name,
  String? qty,
  int paisa,
  String by, {
  bool checked = false,
  int position = 0,
}) =>
    ShoppingItem(
      id: id,
      listId: 'list1',
      name: name,
      qtyText: qty,
      estPricePaisa: paisa,
      addedBy: by,
      checkedBy: checked ? by : null,
      checkedAt: checked ? '2026-11-01T08:00:00.000Z' : null,
      position: position,
      updatedAt: '2026-11-01T08:00:00.000Z',
    );

List<ShoppingItem> bazaarBoardItems() => [
      bazaarItem(
        'i1',
        'চাল',
        '৫ কেজি',
        35000,
        'u-ammu',
        checked: true,
        position: 0,
      ),
      bazaarItem(
        'i2',
        'ডাল',
        '২ কেজি',
        26000,
        'u-ammu',
        checked: true,
        position: 1,
      ),
      bazaarItem('i3', 'ইলিশ', '২ কেজি', 280000, 'u-abbu', position: 2),
      bazaarItem('i4', 'তেল', '১ লিটার', 18000, 'u-dadi', position: 3),
    ];

List<Override> bazaarOverrides(
  FakeShoppingRepository repo, {
  FamilyRole role = FamilyRole.member,
}) =>
    [
      shoppingRepositoryProvider.overrideWithValue(repo),
      membersProvider.overrideWith(
        (ref) => Stream.value(const [
          Member(userId: 'u-abbu', name: 'আব্বু', role: FamilyRole.owner),
          Member(userId: 'u-ammu', name: 'আম্মু', role: FamilyRole.admin),
          Member(userId: 'u-dadi', name: 'দাদি', role: FamilyRole.member),
        ]),
      ),
      currentRoleFutureProvider.overrideWith((ref) async => role),
    ];
