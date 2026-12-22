import 'dart:async';
import 'dart:convert';

import 'package:drift/drift.dart';
import 'package:uuid/uuid.dart';

import '../../../data/api/api_exception.dart';
import '../../../data/api/api_transport.dart';
import '../../../data/database/database.dart';
import '../../../data/realtime/catch_up.dart';
import '../../../data/realtime/frames.dart';
import '../../../data/realtime/realtime_client.dart';
import '../domain/shopping_item.dart';

export '../domain/shopping_item.dart';

/// Archived lists kept on the phone (T-MOB-63 step 5).
const int kShoppingKeepArchived = 10;

/// Meta key of the offline queue (T-MOB-63): a JSON list of not yet sent changes, oldest first.
const String kShoppingQueueKey = 'shopping_queue';

/// The family bazaar list (FR-SHOP-01..03). Every call works on the active list of the family;
/// changes are written to Drift at once and sent in order when the phone is online.
abstract class ShoppingRepository implements CatchUp {
  /// The list being shown, created on the server when the family has none. Null while that is
  /// not possible (offline and no list cached yet).
  Future<String?> activeListId();

  /// The lines of [listId] in order, then every change (also changes from other phones).
  Stream<List<ShoppingItem>> watch(String listId);

  /// Adds a line at the end of the active list.
  Future<void> add(String name, String? qty, int? pricePaisa);

  /// Ticks or un-ticks a line.
  Future<void> toggle(String id);

  Future<void> remove(String id);

  /// What D4 starts with for the checked lines of [listId].
  Future<ShoppingExpenseDraft> toExpenseDraft(String listId);

  /// "তালিকা শেষ": archives [listId]; the newest 10 archived lists are kept.
  Future<void> finishList(String listId);

  /// Changes waiting to be sent.
  Future<int> pendingCount();

  void dispose();
}

/// REST calls of `/v1/families/:id/shopping-lists`.
class ShoppingApi {
  ShoppingApi(this._t);
  final ApiTransport _t;

  String _base(String familyId) => '/v1/families/$familyId/shopping-lists';

  Future<List<Map<String, dynamic>>> lists(String familyId) async {
    final r = await _t.send('GET', _base(familyId));
    final list = r is Map ? r['items'] : r;
    return [
      if (list is List)
        for (final x in list)
          if (x is Map) Map<String, dynamic>.from(x),
    ];
  }

  Future<Map<String, dynamic>> createList(String familyId, String name) async {
    final r = await _t.send('POST', _base(familyId), body: {'name': name});
    return Map<String, dynamic>.from(r as Map);
  }

  Future<Map<String, dynamic>> list(String familyId, String listId) async {
    final r = await _t.send('GET', '${_base(familyId)}/$listId');
    return Map<String, dynamic>.from(r as Map);
  }

  Future<Map<String, dynamic>> addItem(
    String familyId,
    String listId,
    Map<String, Object?> body,
  ) async {
    final r =
        await _t.send('POST', '${_base(familyId)}/$listId/items', body: body);
    return Map<String, dynamic>.from(r as Map);
  }

  Future<Map<String, dynamic>> patchItem(
    String familyId,
    String listId,
    String itemId,
    Map<String, Object?> body,
  ) async {
    final r = await _t.send(
      'PATCH',
      '${_base(familyId)}/$listId/items/$itemId',
      body: body,
    );
    return Map<String, dynamic>.from(r as Map);
  }

  Future<void> deleteItem(String familyId, String listId, String itemId) =>
      _t.send('DELETE', '${_base(familyId)}/$listId/items/$itemId');
}

/// Drift is the truth for the screen; REST and `shopping.item` frames feed it, last write per
/// item wins by `updatedAt`. Decisions: the server has no archive call, so "তালিকা শেষ" is kept
/// on the phone (archived lists are skipped when the server list is read); a first list cannot be
/// made offline (the server gives list ids).
class LocalShoppingRepository implements ShoppingRepository {
  LocalShoppingRepository(
    this._db,
    this._api, {
    required String? familyId,
    required Stream<RealtimeEvent> events,
    Future<String?> Function()? meId,
    DateTime Function()? clock,
    String Function()? newId,
  })  : _familyId = familyId,
        _meId = meId ?? (() async => null),
        _clock = clock ?? DateTime.now,
        _newId = newId ?? (() => const Uuid().v4()) {
    _sub = events.listen(_onEvent);
  }

  final AppDatabase _db;
  final ShoppingApi _api;
  final String? _familyId;
  final Future<String?> Function() _meId;
  final DateTime Function() _clock;
  final String Function() _newId;
  late final StreamSubscription<RealtimeEvent> _sub;
  bool _disposed = false;
  Future<void> _chain = Future.value();

  String get _now => _clock().toUtc().toIso8601String();

  /// Runs [body] after every earlier queued call; keeps the queue and Drift consistent.
  Future<T> _serial<T>(Future<T> Function() body) {
    final c = Completer<T>();
    _chain = _chain.then((_) async {
      try {
        c.complete(await body());
      } catch (e, s) {
        c.completeError(e, s);
      }
    });
    return c.future;
  }

  // ---------------------------------------------------------------- lists

  String get _activeKey => 'shopping_active_list:${_familyId ?? ''}';

  Future<String?> _meta(String key) async {
    final row = await (_db.select(_db.meta)..where((m) => m.key.equals(key)))
        .getSingleOrNull();
    return row?.value;
  }

  Future<void> _setMeta(String key, String value) => _db
      .into(_db.meta)
      .insertOnConflictUpdate(MetaCompanion.insert(key: key, value: value));

  Future<ShoppingListRow?> _localActive() async {
    final fam = _familyId;
    if (fam == null) return null;
    final id = await _meta(_activeKey);
    if (id != null) {
      final row = await (_db.select(_db.shoppingLists)
            ..where((l) => l.id.equals(id) & l.archivedAt.isNull()))
          .getSingleOrNull();
      if (row != null) return row;
    }
    return (_db.select(_db.shoppingLists)
          ..where((l) => l.familyId.equals(fam) & l.archivedAt.isNull())
          ..orderBy([(l) => OrderingTerm.asc(l.id)])
          ..limit(1))
        .getSingleOrNull();
  }

  @override
  Future<String?> activeListId() => _serial(_ensureList);

  Future<String?> _ensureList() async {
    final fam = _familyId;
    if (fam == null) return null;
    final local = await _localActive();
    if (local != null) return local.id;
    try {
      final rows = await _api.lists(fam);
      for (final r in rows) {
        final id = r['id'];
        if (id is! String || r['archivedAt'] != null) continue;
        final existing = await (_db.select(_db.shoppingLists)
              ..where((l) => l.id.equals(id)))
            .getSingleOrNull();
        if (existing?.archivedAt != null) continue; // finished on this phone
        await _putList(id, fam, r['name'] as String? ?? '');
        return id;
      }
      final made = await _api.createList(fam, 'বাজার');
      final id = made['id'] as String;
      await _putList(id, fam, made['name'] as String? ?? 'বাজার');
      return id;
    } on ApiException {
      return null;
    }
  }

  Future<void> _putList(String id, String fam, String name) async {
    await _db.into(_db.shoppingLists).insertOnConflictUpdate(
          ShoppingListsCompanion.insert(
            id: id,
            familyId: fam,
            name: name,
          ),
        );
    await _setMeta(_activeKey, id);
  }

  // ---------------------------------------------------------------- reads

  static ShoppingItem _item(ShoppingItemRow r) => ShoppingItem(
        id: r.id,
        listId: r.listId,
        name: r.name,
        qtyText: r.qtyText,
        estPricePaisa: r.estPricePaisa,
        addedBy: r.addedBy,
        checkedBy: r.checkedBy,
        checkedAt: r.checkedAt,
        position: r.position,
        updatedAt: r.updatedAt,
      );

  @override
  Stream<List<ShoppingItem>> watch(String listId) => (_db.select(
        _db.shoppingItems,
      )
            ..where((i) => i.listId.equals(listId))
            ..orderBy([
              (i) => OrderingTerm.asc(i.position),
              (i) => OrderingTerm.asc(i.id),
            ]))
          .watch()
          .map((rows) => [for (final r in rows) _item(r)]);

  Future<ShoppingItemRow?> _row(String id) =>
      (_db.select(_db.shoppingItems)..where((i) => i.id.equals(id)))
          .getSingleOrNull();

  // --------------------------------------------------------------- writes

  @override
  Future<void> add(String name, String? qty, int? pricePaisa) => _serial(
        () async {
          final listId = await _ensureList();
          if (listId == null) {
            throw ApiException(0, 'No shopping list yet; go online once.');
          }
          final maxPos = await (_db.selectOnly(_db.shoppingItems)
                ..addColumns([_db.shoppingItems.position.max()])
                ..where(_db.shoppingItems.listId.equals(listId)))
              .map((r) => r.read(_db.shoppingItems.position.max()))
              .getSingle();
          final id = _newId();
          final now = _now;
          final cleanQty = (qty ?? '').trim();
          await _db.into(_db.shoppingItems).insertOnConflictUpdate(
                ShoppingItemsCompanion.insert(
                  id: id,
                  listId: listId,
                  name: name.trim(),
                  qtyText: Value(cleanQty.isEmpty ? null : cleanQty),
                  estPricePaisa: Value(pricePaisa),
                  addedBy: (await _meId()) ?? '',
                  position: (maxPos ?? -1) + 1,
                  updatedAt: now,
                ),
              );
          await _enqueue({
            'op': 'add',
            'listId': listId,
            'id': id,
            'name': name.trim(),
            'qtyText': cleanQty.isEmpty ? null : cleanQty,
            'estPricePaisa': pricePaisa,
          });
          await _flush();
        },
      );

  @override
  Future<void> toggle(String id) => _serial(() async {
        final row = await _row(id);
        if (row == null) return;
        final nowChecked = row.checkedAt == null;
        final now = _now;
        final me = await _meId();
        await (_db.update(_db.shoppingItems)..where((i) => i.id.equals(id)))
            .write(
          ShoppingItemsCompanion(
            checkedBy: Value(nowChecked ? me : null),
            checkedAt: Value(nowChecked ? now : null),
            updatedAt: Value(now),
          ),
        );
        await _enqueue({
          'op': 'check',
          'listId': row.listId,
          'id': id,
          'checked': nowChecked,
        });
        await _flush();
      });

  @override
  Future<void> remove(String id) => _serial(() async {
        final row = await _row(id);
        if (row == null) return;
        await (_db.delete(_db.shoppingItems)..where((i) => i.id.equals(id)))
            .go();
        await _enqueue({'op': 'remove', 'listId': row.listId, 'id': id});
        await _flush();
      });

  @override
  Future<ShoppingExpenseDraft> toExpenseDraft(String listId) async {
    final rows = await (_db.select(_db.shoppingItems)
          ..where((i) => i.listId.equals(listId))
          ..orderBy([(i) => OrderingTerm.asc(i.position)]))
        .get();
    return draftFromItems(rows.map(_item));
  }

  @override
  Future<void> finishList(String listId) => _serial(() async {
        await (_db.update(_db.shoppingLists)..where((l) => l.id.equals(listId)))
            .write(ShoppingListsCompanion(archivedAt: Value(_now)));
        final archived = await (_db.select(_db.shoppingLists)
              ..where((l) => l.archivedAt.isNotNull())
              ..orderBy([(l) => OrderingTerm.desc(l.archivedAt)]))
            .get();
        for (final old in archived.skip(kShoppingKeepArchived)) {
          await (_db.delete(_db.shoppingItems)
                ..where((i) => i.listId.equals(old.id)))
              .go();
          await (_db.delete(_db.shoppingLists)
                ..where((l) => l.id.equals(old.id)))
              .go();
        }
      });

  // ---------------------------------------------------------------- queue

  Future<List<Map<String, dynamic>>> _queue() async {
    final raw = await _meta(kShoppingQueueKey);
    if (raw == null || raw.isEmpty) return [];
    try {
      return [
        for (final x in jsonDecode(raw) as List)
          Map<String, dynamic>.from(x as Map),
      ];
    } catch (_) {
      return [];
    }
  }

  Future<void> _saveQueue(List<Map<String, dynamic>> q) =>
      _setMeta(kShoppingQueueKey, jsonEncode(q));

  Future<void> _enqueue(Map<String, dynamic> op) async {
    final q = await _queue();
    // Removing an item that was never sent cancels its queued changes.
    if (op['op'] == 'remove' &&
        q.any((o) => o['op'] == 'add' && o['id'] == op['id'])) {
      q.removeWhere((o) => o['id'] == op['id']);
    } else {
      q.add(op);
    }
    await _saveQueue(q);
  }

  @override
  Future<int> pendingCount() async => (await _queue()).length;

  /// Sends the queue in order; stops at the first change that cannot be sent now (offline or a
  /// server error). A change the server refuses (4xx) is dropped so it cannot block the rest.
  Future<void> _flush() async {
    final fam = _familyId;
    if (fam == null) return;
    var q = await _queue();
    while (q.isNotEmpty) {
      final op = q.first;
      try {
        final listId = op['listId'] as String;
        final id = op['id'] as String;
        switch (op['op']) {
          case 'add':
            final r = await _api.addItem(fam, listId, {
              'id': id,
              'name': op['name'],
              'qtyText': op['qtyText'],
              'estPricePaisa': op['estPricePaisa'],
            });
            await _applyServerItem(
              ShoppingItem.fromJson(r, listId: listId),
              force: true,
            );
          case 'check':
            final r = await _api.patchItem(
              fam,
              listId,
              id,
              {'checked': op['checked']},
            );
            await _applyServerItem(
              ShoppingItem.fromJson(r, listId: listId),
              force: true,
            );
          case 'remove':
            await _api.deleteItem(fam, listId, id);
        }
      } on ApiException catch (e) {
        if (e.status == 0 || e.status >= 500 || e.status == 401) return;
        // 4xx (e.g. 404 item gone): drop it.
      }
      q = await _queue();
      if (q.isNotEmpty) q.removeAt(0);
      await _saveQueue(q);
    }
  }

  // ----------------------------------------------------------------- sync

  /// Applies [item] unless the stored one is newer (last write wins per item).
  Future<void> _applyServerItem(
    ShoppingItem? item, {
    bool force = false,
  }) async {
    if (item == null) return;
    final old = await _row(item.id);
    // The answer to my own change is the server's truth: from then on the stored time is the
    // server's, so a later event compares like with like (phone clocks may differ).
    if (!force && old != null && _newer(old.updatedAt, item.updatedAt)) return;
    await _db.into(_db.shoppingItems).insertOnConflictUpdate(
          ShoppingItemsCompanion.insert(
            id: item.id,
            listId: item.listId,
            name: item.name,
            qtyText: Value(item.qtyText),
            estPricePaisa: Value(item.estPricePaisa),
            addedBy: item.addedBy,
            checkedBy: Value(item.checkedBy),
            checkedAt: Value(item.checkedAt),
            position: item.position,
            updatedAt: item.updatedAt,
          ),
        );
  }

  /// True when [a] is a strictly later instant than [b].
  static bool _newer(String a, String b) {
    final da = DateTime.tryParse(a);
    final db = DateTime.tryParse(b);
    if (da == null || db == null) return false;
    return da.isAfter(db);
  }

  void _onEvent(RealtimeEvent e) {
    if (e is! ShoppingItemEvent || _disposed) return;
    unawaited(
      _serial(() async {
        if (_disposed) return;
        final item = ShoppingItem.fromJson(e.item, listId: e.listId);
        if (item == null) return;
        final list = await (_db.select(_db.shoppingLists)
              ..where((l) => l.id.equals(item.listId)))
            .getSingleOrNull();
        if (list == null || list.archivedAt != null) return;
        if (e.op == 'delete') {
          await (_db.delete(_db.shoppingItems)
                ..where((i) => i.id.equals(item.id)))
              .go();
          return;
        }
        // A change of mine that is still waiting stays on top until it is sent.
        await _applyServerItem(item);
      }).catchError((Object _) {}),
    );
  }

  @override
  Future<void> catchUp() => _serial(() async {
        final fam = _familyId;
        if (fam == null) return;
        final listId = await _ensureList();
        if (listId == null) return;
        await _flush();
        if ((await _queue()).isNotEmpty) return; // still offline
        try {
          final data = await _api.list(fam, listId);
          final raw = data['items'];
          final fresh = [
            if (raw is List)
              for (final x in raw)
                if (ShoppingItem.fromJson(x, listId: listId) case final i?) i,
          ];
          for (final i in fresh) {
            await _applyServerItem(i);
          }
          final ids = fresh.map((i) => i.id).toSet();
          await (_db.delete(_db.shoppingItems)
                ..where((i) => i.listId.equals(listId) & i.id.isNotIn(ids)))
              .go();
        } on ApiException {
          // Offline: the next connect tries again.
        }
      });

  @override
  void dispose() {
    if (_disposed) return;
    _disposed = true;
    unawaited(_sub.cancel());
  }
}

/// In-memory list for screen tests and previews. [putRemote] acts like a change from another
/// phone arriving.
class FakeShoppingRepository implements ShoppingRepository {
  FakeShoppingRepository({
    List<ShoppingItem> items = const [],
    this.listId = 'list1',
    this.me = 'u1',
  }) : _items = [...items];

  final String listId;
  final String me;
  List<ShoppingItem> _items;
  final _changes = StreamController<List<ShoppingItem>>.broadcast();
  int _seq = 0;
  bool finished = false;
  int catchUps = 0;

  /// What [add] throws instead when set (e.g. to test the offline message).
  Object? addError;

  void _emit() => _changes.add(List.unmodifiable(_items));

  void putRemote(ShoppingItem i) {
    _items = [
      for (final x in _items)
        if (x.id != i.id) x,
      i,
    ]..sort((a, b) => a.position.compareTo(b.position));
    _emit();
  }

  @override
  Future<String?> activeListId() async => listId;

  @override
  Stream<List<ShoppingItem>> watch(String listId) => Stream.multi((c) {
        c.add(List.unmodifiable(_items));
        final s = _changes.stream.listen(c.add);
        c.onCancel = s.cancel;
      });

  @override
  Future<void> add(String name, String? qty, int? pricePaisa) async {
    if (addError != null) throw addError!;
    _seq++;
    _items = [
      ..._items,
      ShoppingItem(
        id: 'n$_seq',
        listId: listId,
        name: name,
        qtyText: (qty ?? '').isEmpty ? null : qty,
        estPricePaisa: pricePaisa,
        addedBy: me,
        position: _items.length,
        updatedAt: DateTime.utc(2026, 11, 1, 0, 0, _seq).toIso8601String(),
      ),
    ];
    _emit();
  }

  @override
  Future<void> toggle(String id) async {
    _seq++;
    final at = DateTime.utc(2026, 11, 1, 1, 0, _seq).toIso8601String();
    _items = [
      for (final i in _items)
        if (i.id == id)
          ShoppingItem(
            id: i.id,
            listId: i.listId,
            name: i.name,
            qtyText: i.qtyText,
            estPricePaisa: i.estPricePaisa,
            addedBy: i.addedBy,
            checkedBy: i.checked ? null : me,
            checkedAt: i.checked ? null : at,
            position: i.position,
            updatedAt: at,
          )
        else
          i,
    ];
    _emit();
  }

  @override
  Future<void> remove(String id) async {
    _items = [
      for (final i in _items)
        if (i.id != id) i,
    ];
    _emit();
  }

  @override
  Future<ShoppingExpenseDraft> toExpenseDraft(String listId) async =>
      draftFromItems(_items);

  @override
  Future<void> finishList(String listId) async {
    finished = true;
    _items = [];
    _emit();
  }

  @override
  Future<int> pendingCount() async => 0;

  @override
  Future<void> catchUp() async => catchUps++;

  @override
  void dispose() {}
}
