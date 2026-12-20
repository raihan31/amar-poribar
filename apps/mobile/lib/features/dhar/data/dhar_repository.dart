import 'dart:async';

import 'package:drift/drift.dart';
import 'package:uuid/uuid.dart';

import '../../../data/api/api_exception.dart';
import '../../../data/api/api_transport.dart';
import '../../../data/database/database.dart';
import '../domain/dhar_status.dart';

export '../domain/dhar_status.dart';

/// What the edit sheet sends (FR-LEND-01). Amounts are integer paisa.
class DharDraft {
  const DharDraft({
    required this.direction,
    required this.personName,
    this.personPhone,
    required this.amountPaisa,
    required this.date,
    this.dueDate,
    this.note,
    this.isPrivate = false,
  });

  final DharDirection direction;
  final String personName;
  final String? personPhone;
  final int amountPaisa;
  final String date;
  final String? dueDate;
  final String? note;
  final bool isPrivate;
}

/// Money lent and borrowed of the active family. Online-first: a write goes to the server and
/// the answer is cached in Drift; reads come from the cache and [refresh] updates it. Dhar never
/// touches spending reports (FR-LEND-04).
abstract class DharRepository {
  /// Entries of the family, live from the cache. The server hides private entries of others.
  Stream<List<DharEntry>> watch();

  /// Reads the server list into the cache. Throws [ApiException] when offline.
  Future<void> refresh();

  /// Creates [draft], or changes the entry [id].
  Future<void> save(DharDraft draft, {String? id});

  /// Adds a part payment of [amountPaisa] to [id].
  Future<void> addRepayment(String id, int amountPaisa, {required String date});

  /// "ফেরত পেয়েছি": one tap settles by adding a repayment of the whole remaining amount.
  Future<void> settle(String id, {required String date});
}

/// REST calls of `/v1/families/:id/dhar`.
class DharApi {
  DharApi(this._t);
  final ApiTransport _t;

  String _base(String fam) => '/v1/families/$fam/dhar';

  Future<List<Object?>> list(String fam) async {
    final r = await _t.send('GET', _base(fam));
    final l = r is Map ? r['items'] : r;
    return l is List ? l : const [];
  }

  Future<Object?> create(String fam, Map<String, Object?> body) =>
      _t.send('POST', _base(fam), body: body);

  Future<Object?> patch(String fam, String id, Map<String, Object?> body) =>
      _t.send('PATCH', '${_base(fam)}/$id', body: body);

  Future<Object?> repay(String fam, String id, Map<String, Object?> body) =>
      _t.send('POST', '${_base(fam)}/$id/repayments', body: body);
}

class LocalDharRepository implements DharRepository {
  LocalDharRepository(
    this._db,
    this._api, {
    required String? familyId,
    Future<String?> Function()? meId,
    DateTime Function()? clock,
    String Function()? newId,
  })  : _familyId = familyId,
        _meId = meId ?? (() async => null),
        _clock = clock ?? DateTime.now,
        _newId = newId ?? (() => const Uuid().v4());

  final AppDatabase _db;
  final DharApi _api;
  final String? _familyId;
  final Future<String?> Function() _meId;
  final DateTime Function() _clock;
  final String Function() _newId;

  String get _fam => _familyId ?? '';

  @override
  Stream<List<DharEntry>> watch() {
    final entries = _db.select(_db.dharEntries)
      ..where((e) => e.familyId.equals(_fam))
      ..orderBy(
        [(e) => OrderingTerm.desc(e.date), (e) => OrderingTerm.asc(e.id)],
      );
    return entries.watch().asyncMap((rows) async {
      final ids = [for (final r in rows) r.id];
      final reps = ids.isEmpty
          ? <DharRepaymentRow>[]
          : await (_db.select(_db.dharRepayments)
                ..where((r) => r.dharId.isIn(ids))
                ..orderBy([(r) => OrderingTerm.asc(r.date)]))
              .get();
      return [
        for (final r in rows)
          DharEntry(
            id: r.id,
            direction: DharDirection.parse(r.direction) ?? DharDirection.lent,
            personName: r.personName,
            personPhone: r.personPhone,
            amountPaisa: r.amountPaisa,
            date: r.date,
            dueDate: r.dueDate,
            note: r.note,
            isPrivate: r.isPrivate,
            createdBy: r.createdBy,
            settledAt: r.settledAt,
            updatedAt: r.updatedAt,
            repayments: [
              for (final p in reps)
                if (p.dharId == r.id)
                  DharRepayment(
                    id: p.id,
                    amountPaisa: p.amountPaisa,
                    date: p.date,
                  ),
            ],
          ),
      ];
    });
  }

  Future<void> _put(DharEntry e) async {
    await _db.transaction(() async {
      await _db.into(_db.dharEntries).insertOnConflictUpdate(
            DharEntriesCompanion.insert(
              id: e.id,
              familyId: _fam,
              direction: e.direction.name,
              personName: e.personName,
              personPhone: Value(e.personPhone),
              amountPaisa: e.amountPaisa,
              date: e.date,
              dueDate: Value(e.dueDate),
              note: Value(e.note),
              isPrivate: Value(e.isPrivate),
              createdBy: e.createdBy,
              settledAt: Value(e.settledAt),
              updatedAt: e.updatedAt,
            ),
          );
      await (_db.delete(_db.dharRepayments)
            ..where((r) => r.dharId.equals(e.id)))
          .go();
      for (final r in e.repayments) {
        await _db.into(_db.dharRepayments).insertOnConflictUpdate(
              DharRepaymentsCompanion.insert(
                id: r.id,
                dharId: e.id,
                amountPaisa: r.amountPaisa,
                date: r.date,
              ),
            );
      }
    });
  }

  @override
  Future<void> refresh() async {
    final rows = await _api.list(_fam);
    final fresh = [
      for (final r in rows)
        if (DharEntry.fromJson(r) case final e?) e,
    ];
    final old = await (_db.select(_db.dharEntries)
          ..where((e) => e.familyId.equals(_fam)))
        .get();
    final keep = {for (final e in fresh) e.id};
    for (final o in old) {
      if (keep.contains(o.id)) continue;
      await (_db.delete(_db.dharRepayments)
            ..where((r) => r.dharId.equals(o.id)))
          .go();
      await (_db.delete(_db.dharEntries)..where((e) => e.id.equals(o.id))).go();
    }
    for (final e in fresh) {
      await _put(e);
    }
  }

  Future<DharEntry?> _cached(String id) async {
    final all = await watch().first;
    for (final e in all) {
      if (e.id == id) return e;
    }
    return null;
  }

  @override
  Future<void> save(DharDraft d, {String? id}) async {
    final body = <String, Object?>{
      'direction': d.direction.name,
      'personName': d.personName.trim(),
      'personPhone': d.personPhone,
      'amountPaisa': d.amountPaisa,
      'date': d.date,
      'dueDate': d.dueDate,
      'note': d.note,
      'isPrivate': d.isPrivate,
    };
    final Object? r;
    if (id == null) {
      final newId = _newId();
      r = await _api.create(_fam, {'id': newId, ...body});
      final e = DharEntry.fromJson(r) ??
          DharEntry(
            id: newId,
            direction: d.direction,
            personName: d.personName.trim(),
            personPhone: d.personPhone,
            amountPaisa: d.amountPaisa,
            date: d.date,
            dueDate: d.dueDate,
            note: d.note,
            isPrivate: d.isPrivate,
            createdBy: (await _meId()) ?? '',
            updatedAt: _clock().toUtc().toIso8601String(),
          );
      await _put(e);
    } else {
      r = await _api.patch(_fam, id, body);
      final old = await _cached(id);
      final e = DharEntry.fromJson(r) ??
          DharEntry(
            id: id,
            direction: d.direction,
            personName: d.personName.trim(),
            personPhone: d.personPhone,
            amountPaisa: d.amountPaisa,
            date: d.date,
            dueDate: d.dueDate,
            note: d.note,
            isPrivate: d.isPrivate,
            createdBy: old?.createdBy ?? '',
            settledAt: old?.settledAt,
            repayments: old?.repayments ?? const [],
            updatedAt: _clock().toUtc().toIso8601String(),
          );
      await _put(e);
    }
  }

  @override
  Future<void> addRepayment(
    String id,
    int amountPaisa, {
    required String date,
  }) async {
    final old = await _cached(id);
    if (old == null) return;
    if (amountPaisa <= 0 || amountPaisa > old.remainingPaisa) {
      throw ApiException(409, 'over_repayment', code: 'over_repayment');
    }
    final repId = _newId();
    final r = await _api.repay(_fam, id, {
      'id': repId,
      'amountPaisa': amountPaisa,
      'paidOn': date,
      'date': date,
    });
    final fromServer = DharEntry.fromJson(r);
    if (fromServer != null) {
      await _put(fromServer);
      return;
    }
    final repayments = [
      ...old.repayments,
      DharRepayment(id: repId, amountPaisa: amountPaisa, date: date),
    ];
    final now = _clock().toUtc().toIso8601String();
    final done =
        repayments.fold<int>(0, (a, x) => a + x.amountPaisa) >= old.amountPaisa;
    await _put(
      old.copyWith(
        repayments: repayments,
        settledAt: done ? now : null,
        updatedAt: now,
      ),
    );
  }

  @override
  Future<void> settle(String id, {required String date}) async {
    final old = await _cached(id);
    if (old == null || old.remainingPaisa <= 0) return;
    await addRepayment(id, old.remainingPaisa, date: date);
  }
}

/// In-memory [DharRepository] for tests and screens before the server is there.
class FakeDharRepository implements DharRepository {
  FakeDharRepository({List<DharEntry> entries = const []})
      : _entries = [...entries];

  List<DharEntry> _entries;
  final _changes = StreamController<List<DharEntry>>.broadcast();
  int _seq = 0;
  int refreshes = 0;

  /// What every write throws instead when set (to test the offline message).
  Object? error;

  List<DharEntry> get entries => List.unmodifiable(_entries);

  void _emit() => _changes.add(List.unmodifiable(_entries));

  @override
  Stream<List<DharEntry>> watch() => Stream.multi((c) {
        c.add(List.unmodifiable(_entries));
        final s = _changes.stream.listen(c.add);
        c.onCancel = s.cancel;
      });

  @override
  Future<void> refresh() async {
    refreshes++;
  }

  @override
  Future<void> save(DharDraft d, {String? id}) async {
    if (error != null) throw error!;
    if (id == null) {
      _seq++;
      _entries = [
        ..._entries,
        DharEntry(
          id: 'n$_seq',
          direction: d.direction,
          personName: d.personName.trim(),
          personPhone: d.personPhone,
          amountPaisa: d.amountPaisa,
          date: d.date,
          dueDate: d.dueDate,
          note: d.note,
          isPrivate: d.isPrivate,
          createdBy: 'u1',
        ),
      ];
    } else {
      _entries = [
        for (final e in _entries)
          if (e.id == id)
            DharEntry(
              id: id,
              direction: d.direction,
              personName: d.personName.trim(),
              personPhone: d.personPhone,
              amountPaisa: d.amountPaisa,
              date: d.date,
              dueDate: d.dueDate,
              note: d.note,
              isPrivate: d.isPrivate,
              createdBy: e.createdBy,
              settledAt: e.settledAt,
              repayments: e.repayments,
            )
          else
            e,
      ];
    }
    _emit();
  }

  @override
  Future<void> addRepayment(
    String id,
    int amountPaisa, {
    required String date,
  }) async {
    if (error != null) throw error!;
    _entries = [
      for (final e in _entries)
        if (e.id == id)
          () {
            if (amountPaisa <= 0 || amountPaisa > e.remainingPaisa) {
              throw ApiException(409, 'over_repayment', code: 'over_repayment');
            }
            _seq++;
            final reps = [
              ...e.repayments,
              DharRepayment(
                id: 'r$_seq',
                amountPaisa: amountPaisa,
                date: date,
              ),
            ];
            final done =
                reps.fold<int>(0, (a, r) => a + r.amountPaisa) >= e.amountPaisa;
            return e.copyWith(
              repayments: reps,
              settledAt: done ? '${date}T00:00:00.000Z' : null,
            );
          }()
        else
          e,
    ];
    _emit();
  }

  @override
  Future<void> settle(String id, {required String date}) async {
    for (final e in _entries) {
      if (e.id == id && e.remainingPaisa > 0) {
        await addRepayment(id, e.remainingPaisa, date: date);
      }
    }
  }
}
