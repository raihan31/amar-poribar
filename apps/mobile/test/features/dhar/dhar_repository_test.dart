import 'package:amar_poribar/data/api/api_exception.dart';
import 'package:amar_poribar/data/database/database.dart';
import 'package:amar_poribar/features/dhar/data/dhar_repository.dart';
import 'package:flutter_test/flutter_test.dart';

class _Api implements DharApi {
  List<Object?> rows = [];
  bool offline = false;
  final calls = <String>[];

  void _check() {
    if (offline) throw ApiException(0, 'offline');
  }

  @override
  Future<List<Object?>> list(String fam) async {
    _check();
    return rows;
  }

  @override
  Future<Object?> create(String fam, Map<String, Object?> body) async {
    _check();
    calls.add('create');
    return null;
  }

  @override
  Future<Object?> patch(
    String fam,
    String id,
    Map<String, Object?> body,
  ) async {
    _check();
    calls.add('patch');
    return null;
  }

  @override
  Future<Object?> repay(
    String fam,
    String id,
    Map<String, Object?> body,
  ) async {
    _check();
    calls.add('repay ${body['amountPaisa']}');
    return null;
  }
}

void main() {
  late AppDatabase db;
  late _Api api;
  late LocalDharRepository repo;
  var n = 0;

  setUp(() {
    db = AppDatabase.memory();
    api = _Api();
    n = 0;
    repo = LocalDharRepository(
      db,
      api,
      familyId: 'fam1',
      newId: () => 'id${++n}',
      clock: () => DateTime.utc(2026, 11, 11),
    );
  });
  tearDown(() => db.close());

  const draft = DharDraft(
    direction: DharDirection.lent,
    personName: 'রফিক',
    amountPaisa: 100000,
    date: '2026-11-11',
    dueDate: '2026-12-10',
  );

  test('refresh fills the cache and drops entries the server no longer has',
      () async {
    api.rows = [
      {
        'id': 'a',
        'direction': 'lent',
        'personName': 'ক',
        'amountPaisa': 5000,
        'date': '2026-10-01',
        'repayments': [
          {'id': 'r', 'amountPaisa': 1000, 'date': '2026-10-02'},
        ],
      },
      {
        'id': 'b',
        'direction': 'borrowed',
        'personName': 'খ',
        'amountPaisa': 7000,
        'date': '2026-10-01',
      },
    ];
    await repo.refresh();
    var all = await repo.watch().first;
    expect(all.map((e) => e.id).toSet(), {'a', 'b'});
    expect(all.firstWhere((e) => e.id == 'a').remainingPaisa, 4000);
    api.rows = [api.rows.first];
    await repo.refresh();
    all = await repo.watch().first;
    expect(all.single.id, 'a');
    expect(await db.select(db.dharRepayments).get(), hasLength(1));
  });

  test('save then settle: remaining is repaid in one call', () async {
    await repo.save(draft);
    await repo.addRepayment('id1', 30000, date: '2026-11-12');
    await repo.settle('id1', date: '2026-11-13');
    expect(api.calls, ['create', 'repay 30000', 'repay 70000']);
    final e = (await repo.watch().first).single;
    expect(e.remainingPaisa, 0);
    expect(e.settledAt, isNotNull);
    expect(e.repayments, hasLength(2));
  });

  test('more than is left is refused before any call', () async {
    await repo.save(draft);
    expect(
      () => repo.addRepayment('id1', 100001, date: '2026-11-12'),
      throwsA(isA<ApiException>()),
    );
    expect(api.calls, ['create']);
  });

  test('offline write fails and the cache stays as it was', () async {
    api.offline = true;
    await expectLater(repo.save(draft), throwsA(isA<ApiException>()));
    expect(await repo.watch().first, isEmpty);
  });
}
