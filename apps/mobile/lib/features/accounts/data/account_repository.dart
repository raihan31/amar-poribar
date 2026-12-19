import 'dart:async';

import 'package:drift/drift.dart';

import '../../../data/api/ledger_api.dart';
import '../../../data/database/local_store.dart';

/// Account types in the order of the board's chips (FR-ACC-01).
const accountTypes = [
  'cash',
  'bkash',
  'nagad',
  'rocket',
  'upay',
  'bank',
  'card',
  'other',
];

/// One account `{id,name,type,ownerUserId,openingBalancePaisa,balancePaisa,archived}`.
/// [unsyncedPaisa] is the effect of entries made on this phone that the server has not seen yet.
class Account {
  const Account({
    required this.id,
    required this.name,
    required this.type,
    this.ownerUserId,
    this.openingBalancePaisa = 0,
    this.balancePaisa = 0,
    this.archived = false,
    this.unsyncedPaisa = 0,
  });

  final String id;
  final String name;
  final String type;
  final String? ownerUserId;
  final int openingBalancePaisa;
  final int balancePaisa;
  final bool archived;
  final int unsyncedPaisa;

  /// Balance to show: the server's figure, plus local unsynced entries when [offline].
  int shown({required bool offline}) =>
      balancePaisa + (offline ? unsyncedPaisa : 0);
}

/// Accounts of the active family (FR-ACC-01..04). Writes are Owner/Admin only on the server.
abstract class AccountRepository {
  /// Live, non-archived accounts with server balances.
  Stream<List<Account>> watch();

  Future<void> create({
    required String name,
    required String type,
    String? ownerUserId,
    int openingBalancePaisa = 0,
  });

  /// Rename, change owner (null = shared) and/or opening balance.
  Future<void> update(
    String id, {
    String? name,
    String? ownerUserId,
    bool clearOwner = false,
    int? openingBalancePaisa,
  });

  /// Archive instead of delete (FR-ACC-04).
  Future<void> archive(String id);
}

/// Local cache (`CachedAccounts`) plus the ledger API.
class ApiAccountRepository implements AccountRepository {
  ApiAccountRepository(this._store, this._api, this._familyId);

  final LocalStore _store;
  final LedgerApi _api;
  final String _familyId;

  /// Sum of live local entries newer than the last push, per account (expense −, income +,
  /// transfer − amount and fee from the source account; the destination is not stored locally).
  Future<Map<String, int>> _unsynced() async {
    final pushed = int.parse(await _store.getMeta('server_pushed_seq') ?? '0');
    final rows = await (_store.db.select(_store.db.transactions)
          ..where(
            (t) =>
                t.deletedAt.isNull() &
                t.familyId.equals(_familyId) &
                t.accountId.isNotNull() &
                t.localSeq.isBiggerThanValue(pushed),
          ))
        .get();
    final out = <String, int>{};
    for (final t in rows) {
      final delta = t.type == 'income'
          ? t.amountPaisa
          : -(t.amountPaisa + (t.type == 'transfer' ? t.feePaisa : 0));
      out[t.accountId!] = (out[t.accountId!] ?? 0) + delta;
    }
    return out;
  }

  @override
  Stream<List<Account>> watch() {
    final db = _store.db;
    late StreamController<List<Account>> c;
    final subs = <StreamSubscription<dynamic>>[];
    Future<void> emit() async {
      try {
        final unsynced = await _unsynced();
        final rows = await _store.accounts();
        if (c.isClosed) return;
        c.add([
          for (final a in rows)
            if (!a.archived)
              Account(
                id: a.id,
                name: a.name,
                type: a.type,
                ownerUserId: a.ownerUserId,
                openingBalancePaisa: a.openingBalancePaisa,
                balancePaisa: a.balancePaisa,
                archived: a.archived,
                unsyncedPaisa: unsynced[a.id] ?? 0,
              ),
        ]);
      } catch (_) {
        // The database closed while a refresh was running.
      }
    }

    c = StreamController<List<Account>>(
      onListen: () {
        subs.add(db.select(db.cachedAccounts).watch().listen((_) => emit()));
        subs.add(db.select(db.transactions).watch().listen((_) => emit()));
        subs.add(db.select(db.meta).watch().listen((_) => emit()));
      },
      onCancel: () async {
        for (final s in subs) {
          await s.cancel();
        }
      },
    );
    return c.stream;
  }

  Future<void> _refresh() async =>
      _store.replaceAccounts(await _api.accountMaps(_familyId));

  @override
  Future<void> create({
    required String name,
    required String type,
    String? ownerUserId,
    int openingBalancePaisa = 0,
  }) async {
    await _api.createAccount(_familyId, {
      'name': name,
      'type': type,
      'ownerUserId': ownerUserId,
      'openingBalancePaisa': openingBalancePaisa,
    });
    await _refresh();
  }

  @override
  Future<void> update(
    String id, {
    String? name,
    String? ownerUserId,
    bool clearOwner = false,
    int? openingBalancePaisa,
  }) async {
    await _api.updateAccount(_familyId, id, {
      if (name != null) 'name': name,
      if (ownerUserId != null || clearOwner) 'ownerUserId': ownerUserId,
      if (openingBalancePaisa != null)
        'openingBalancePaisa': openingBalancePaisa,
    });
    await _refresh();
  }

  @override
  Future<void> archive(String id) async {
    await _api.updateAccount(_familyId, id, {'archived': true});
    await _refresh();
  }
}

/// No family chosen yet.
class EmptyAccountRepository implements AccountRepository {
  const EmptyAccountRepository();

  @override
  Stream<List<Account>> watch() => Stream.value(const <Account>[]);

  @override
  Future<void> create({
    required String name,
    required String type,
    String? ownerUserId,
    int openingBalancePaisa = 0,
  }) async {}

  @override
  Future<void> update(
    String id, {
    String? name,
    String? ownerUserId,
    bool clearOwner = false,
    int? openingBalancePaisa,
  }) async {}

  @override
  Future<void> archive(String id) async {}
}

/// In-memory repository with the board's data (Accounts.dc.html). Used by tests and goldens.
class FakeAccountRepository implements AccountRepository {
  FakeAccountRepository({List<Account>? accounts})
      : _current = accounts ?? boardAccounts;

  /// ক্যাশ ৳৮,৪৫০, আম্মুর বিকাশ ৳১২,৩০০, নগদ ৳৩,১০০, ব্যাংক ৳৯৫,০০০, কার্ড ৳৬,০০০.
  static const boardAccounts = [
    Account(id: 'a-cash', name: 'ক্যাশ', type: 'cash', balancePaisa: 845000),
    Account(
      id: 'a-bkash',
      name: 'আম্মুর বিকাশ',
      type: 'bkash',
      ownerUserId: 'u-ammu',
      balancePaisa: 1230000,
    ),
    Account(
      id: 'a-nagad',
      name: 'নগদ',
      type: 'nagad',
      ownerUserId: 'u-abbu',
      balancePaisa: 310000,
    ),
    Account(
      id: 'a-bank',
      name: 'ব্যাংক',
      type: 'bank',
      ownerUserId: 'u-abbu',
      balancePaisa: 9500000,
    ),
    Account(id: 'a-card', name: 'কার্ড', type: 'card', balancePaisa: 600000),
  ];

  final List<Map<String, dynamic>> created = [];
  final List<Map<String, dynamic>> updated = [];
  final List<String> archivedIds = [];
  List<Account> _current;
  final _changes = StreamController<List<Account>>.broadcast();

  void _emit() => _changes.add(List.unmodifiable(_current));

  @override
  Stream<List<Account>> watch() async* {
    yield _current;
    yield* _changes.stream;
  }

  @override
  Future<void> create({
    required String name,
    required String type,
    String? ownerUserId,
    int openingBalancePaisa = 0,
  }) async {
    created.add({
      'name': name,
      'type': type,
      'ownerUserId': ownerUserId,
      'openingBalancePaisa': openingBalancePaisa,
    });
    _current = [
      ..._current,
      Account(
        id: 'a-new-${created.length}',
        name: name,
        type: type,
        ownerUserId: ownerUserId,
        openingBalancePaisa: openingBalancePaisa,
        balancePaisa: openingBalancePaisa,
      ),
    ];
    _emit();
  }

  @override
  Future<void> update(
    String id, {
    String? name,
    String? ownerUserId,
    bool clearOwner = false,
    int? openingBalancePaisa,
  }) async {
    updated.add({
      'id': id,
      'name': name,
      'ownerUserId': ownerUserId,
      'clearOwner': clearOwner,
      'openingBalancePaisa': openingBalancePaisa,
    });
    _current = [
      for (final a in _current)
        if (a.id != id)
          a
        else
          Account(
            id: a.id,
            name: name ?? a.name,
            type: a.type,
            ownerUserId: clearOwner ? null : (ownerUserId ?? a.ownerUserId),
            openingBalancePaisa: openingBalancePaisa ?? a.openingBalancePaisa,
            balancePaisa: a.balancePaisa +
                ((openingBalancePaisa ?? a.openingBalancePaisa) -
                    a.openingBalancePaisa),
            unsyncedPaisa: a.unsyncedPaisa,
          ),
    ];
    _emit();
  }

  @override
  Future<void> archive(String id) async {
    archivedIds.add(id);
    _current = [
      for (final a in _current)
        if (a.id != id) a,
    ];
    _emit();
  }
}
