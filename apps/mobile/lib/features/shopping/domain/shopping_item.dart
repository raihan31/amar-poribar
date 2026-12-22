/// One line of the shared bazaar list (FR-SHOP-01). Wire shape of T-MOB-63:
/// `{id,listId,name,qtyText,estPricePaisa,addedBy,checkedBy,checkedAt,position,updatedAt}`.
class ShoppingItem {
  const ShoppingItem({
    required this.id,
    required this.listId,
    required this.name,
    this.qtyText,
    this.estPricePaisa,
    required this.addedBy,
    this.checkedBy,
    this.checkedAt,
    required this.position,
    required this.updatedAt,
  });

  final String id;
  final String listId;
  final String name;
  final String? qtyText;
  final int? estPricePaisa;
  final String addedBy;
  final String? checkedBy;
  final String? checkedAt;
  final int position;

  /// ISO 8601 UTC; the last write per item wins by this value.
  final String updatedAt;

  bool get checked => checkedAt != null;

  /// Null when [json] is not an item. [listId] fills in a missing `listId`.
  static ShoppingItem? fromJson(Object? json, {String? listId}) {
    if (json is! Map) return null;
    final id = json['id'];
    final name = json['name'];
    final list = json['listId'] ?? listId;
    if (id is! String || id.isEmpty || name is! String || list is! String) {
      return null;
    }
    final price = json['estPricePaisa'];
    final pos = json['position'];
    return ShoppingItem(
      id: id,
      listId: list,
      name: name,
      qtyText: json['qtyText'] is String ? json['qtyText'] as String : null,
      estPricePaisa: price is num ? price.toInt() : null,
      addedBy: json['addedBy'] is String ? json['addedBy'] as String : '',
      checkedBy:
          json['checkedBy'] is String ? json['checkedBy'] as String : null,
      checkedAt:
          json['checkedAt'] is String ? json['checkedAt'] as String : null,
      position: pos is num ? pos.toInt() : 0,
      updatedAt: json['updatedAt'] is String
          ? json['updatedAt'] as String
          : DateTime.fromMillisecondsSinceEpoch(0, isUtc: true)
              .toIso8601String(),
    );
  }

  Map<String, Object?> toJson() => {
        'id': id,
        'listId': listId,
        'name': name,
        'qtyText': qtyText,
        'estPricePaisa': estPricePaisa,
        'addedBy': addedBy,
        'checkedBy': checkedBy,
        'checkedAt': checkedAt,
        'position': position,
        'updatedAt': updatedAt,
      };

  @override
  bool operator ==(Object other) =>
      other is ShoppingItem &&
      other.id == id &&
      other.listId == listId &&
      other.name == name &&
      other.qtyText == qtyText &&
      other.estPricePaisa == estPricePaisa &&
      other.addedBy == addedBy &&
      other.checkedBy == checkedBy &&
      other.checkedAt == checkedAt &&
      other.position == position &&
      other.updatedAt == updatedAt;

  @override
  int get hashCode => Object.hash(
        id,
        listId,
        name,
        qtyText,
        estPricePaisa,
        addedBy,
        checkedBy,
        checkedAt,
        position,
        updatedAt,
      );
}

/// What "বাজারে খরচ লিখুন" hands to D4: category বাজার, amount = sum of the checked items'
/// estimates, note = their names (T-MOB-63 step 3).
class ShoppingExpenseDraft {
  const ShoppingExpenseDraft({
    required this.amountPaisa,
    required this.note,
    this.categoryKey = 'bazaar',
  });

  final int amountPaisa;
  final String note;
  final String categoryKey;

  @override
  bool operator ==(Object other) =>
      other is ShoppingExpenseDraft &&
      other.amountPaisa == amountPaisa &&
      other.note == note &&
      other.categoryKey == categoryKey;

  @override
  int get hashCode => Object.hash(amountPaisa, note, categoryKey);
}

/// Sum of the estimates of the checked items (unpriced ones count as 0).
int checkedTotal(Iterable<ShoppingItem> items) =>
    items.where((i) => i.checked).fold(0, (a, i) => a + (i.estPricePaisa ?? 0));

/// Sum of the estimates of the items still to buy.
int remainingTotal(Iterable<ShoppingItem> items) => items
    .where((i) => !i.checked)
    .fold(0, (a, i) => a + (i.estPricePaisa ?? 0));

/// The expense draft for [items] (only checked ones count); names joined with ", ".
ShoppingExpenseDraft draftFromItems(Iterable<ShoppingItem> items) {
  final bought = items.where((i) => i.checked).toList();
  return ShoppingExpenseDraft(
    amountPaisa: checkedTotal(bought),
    note: bought.map((i) => i.name).join(', '),
  );
}
