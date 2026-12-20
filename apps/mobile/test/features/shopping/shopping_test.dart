import 'dart:async';

import 'package:amar_poribar/data/api/api_exception.dart';
import 'package:amar_poribar/data/api/api_transport.dart';
import 'package:amar_poribar/data/database/database.dart';
import 'package:amar_poribar/data/realtime/realtime_client.dart';
import 'package:amar_poribar/features/shopping/data/shopping_repository.dart';
import 'package:amar_poribar/features/shopping/domain/item_splitter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import '../../helpers/fake_realtime_server.dart';

/// The server side of `/shopping-lists`: one list, items by id, and a `shopping.item` frame to
/// every connected client after each write (what T-SHOP-02 does).
class _Backend {
  _Backend(this.socket);
  final FakeRealtimeServer socket;
  final Map<String, Map<String, dynamic>> items = {};
  final List<String> calls = [];
  int _t = 0;

  String stamp() => DateTime.utc(2026, 11, 1, 10)
      .add(Duration(seconds: ++_t))
      .toIso8601String();

  void broadcast(Map<String, dynamic> item, {String op = 'upsert'}) =>
      socket.serverSend({
        't': 'shopping.item',
        'listId': 'l1',
        'op': op,
        'item': item,
      });
}

class _Transport extends ApiTransport {
  _Transport(this.backend, this.user)
      : super(MockClient((_) async => http.Response('', 500)), 'http://x');
  final _Backend backend;
  final String user;
  bool offline = false;

  @override
  Future<dynamic> send(String method, String path, {Object? body}) async {
    if (offline) throw ApiException(0, 'offline');
    final b = backend;
    final base = '/v1/families/f1/shopping-lists';
    final map = body is Map ? Map<String, dynamic>.from(body) : null;
    if (path == base && method == 'GET') {
      return {
        'items': [
          {'id': 'l1', 'name': 'বাজার', 'archivedAt': null},
        ],
      };
    }
    if (path == '$base/l1' && method == 'GET') {
      return {
        'id': 'l1',
        'name': 'বাজার',
        'archivedAt': null,
        'items': b.items.values.toList(),
      };
    }
    b.calls.add('$method ${path.substring(base.length)}');
    if (path == '$base/l1/items' && method == 'POST') {
      final id = map!['id'] as String;
      final item = b.items[id] ??= {
        'id': id,
        'listId': 'l1',
        'name': map['name'],
        'qtyText': map['qtyText'],
        'estPricePaisa': map['estPricePaisa'],
        'addedBy': user,
        'checkedBy': null,
        'checkedAt': null,
        'position': b.items.length,
        'updatedAt': b.stamp(),
      };
      b.broadcast(item);
      return item;
    }
    final itemId = path.split('/').last;
    final item = b.items[itemId];
    if (item == null) throw ApiException(404, 'gone');
    if (method == 'PATCH') {
      final at = b.stamp();
      item['checkedBy'] = map!['checked'] == true ? user : null;
      item['checkedAt'] = map['checked'] == true ? at : null;
      item['updatedAt'] = at;
      b.broadcast(item);
      return item;
    }
    if (method == 'DELETE') {
      b.items.remove(itemId);
      b.broadcast({...item, 'deletedAt': b.stamp()}, op: 'delete');
      return null;
    }
    throw StateError('unexpected $method $path');
  }
}

class _Rig {
  _Rig(this.user, _Backend backend, FakeRealtimeServer server, this.clock) {
    db = AppDatabase.memory();
    transport = _Transport(backend, user);
    client = RealtimeClient(
      connector: server.connect,
      accessToken: () async => 'tok',
      refreshToken: (_) async => null,
      deviceId: () async => 'dev-$user',
      familyId: 'f1',
    );
    repo = LocalShoppingRepository(
      db,
      ShoppingApi(transport),
      familyId: 'f1',
      events: client.events,
      meId: () async => user,
      clock: clock,
      newId: () => '$user-${++_n}',
    );
    client.registerCatchUp(repo);
  }

  final String user;
  final DateTime Function() clock;
  int _n = 0;
  late final AppDatabase db;
  late final _Transport transport;
  late final RealtimeClient client;
  late final LocalShoppingRepository repo;

  Future<List<ShoppingItem>> items() async => repo.watch('l1').first;

  Future<void> dispose() async {
    repo.dispose();
    unawaited(client.dispose());
    await db.close();
  }
}

Future<void> _settle() async {
  for (var i = 0; i < 8; i++) {
    await Future<void>.delayed(const Duration(milliseconds: 5));
  }
}

void main() {
  late FakeRealtimeServer server;
  late _Backend backend;
  late _Rig a;
  late _Rig b;
  var tick = 0;
  DateTime clock() =>
      DateTime.utc(2026, 11, 1, 10).add(Duration(seconds: 1000 + ++tick));

  setUp(() async {
    tick = 0;
    server = FakeRealtimeServer();
    backend = _Backend(server);
    a = _Rig('ua', backend, server, clock);
    b = _Rig('ub', backend, server, clock);
    await a.client.connect();
    await b.client.connect();
    await _settle();
  });

  tearDown(() async {
    await a.dispose();
    await b.dispose();
  });

  test('both phones get the same list id and an empty list', () async {
    expect(await a.repo.activeListId(), 'l1');
    expect(await b.repo.activeListId(), 'l1');
    expect(await a.items(), isEmpty);
  });

  test('AC-37 client: an item added on a second phone appears on the first',
      () async {
    await a.repo.activeListId();
    await b.repo.activeListId();
    final seen = <List<String>>[];
    final sub =
        a.repo.watch('l1').listen((l) => seen.add([for (final i in l) i.name]));
    await _settle();
    await b.repo.add('চাল', '৫ কেজি', 35000);
    await _settle();
    expect(seen.last, ['চাল']);
    final row = (await a.items()).single;
    expect(row.qtyText, '৫ কেজি');
    expect(row.estPricePaisa, 35000);
    expect(row.addedBy, 'ub');

    // Ticking on the first phone shows on the second.
    await a.repo.toggle(row.id);
    await _settle();
    final onB = (await b.items()).single;
    expect(onB.checked, isTrue);
    expect(onB.checkedBy, 'ua');

    // And removing.
    await b.repo.remove(row.id);
    await _settle();
    expect(await a.items(), isEmpty);
    await sub.cancel();
  });

  test('last write per item wins by updatedAt', () async {
    await a.repo.activeListId();
    await a.repo.add('ডাল', null, null);
    await _settle();
    final id = (await a.items()).single.id;
    final current = backend.items[id]!;

    // An older frame (before the stored change) is ignored.
    backend.broadcast({
      ...current,
      'name': 'পুরনো',
      'updatedAt': DateTime.utc(2020).toIso8601String(),
    });
    await _settle();
    expect((await a.items()).single.name, 'ডাল');

    // A newer one wins.
    backend.broadcast({
      ...current,
      'name': 'মসুর ডাল',
      'updatedAt': DateTime.utc(2030).toIso8601String(),
    });
    await _settle();
    expect((await a.items()).single.name, 'মসুর ডাল');
  });

  test('toggle offline, then sync sends the changes in order', () async {
    await a.repo.activeListId();
    await a.repo.add('চাল', null, null);
    await a.repo.add('ডাল', null, null);
    await a.repo.add('তেল', null, null);
    await _settle();
    final ids = [for (final i in await a.items()) i.id];
    expect(await b.items(), hasLength(3));
    backend.calls.clear();

    a.transport.offline = true;
    await a.repo.toggle(ids[2]);
    await a.repo.toggle(ids[0]);
    await a.repo.toggle(ids[2]); // un-tick again
    expect((await a.items()).map((i) => i.checked), [true, false, false]);
    expect(await a.repo.pendingCount(), 3);
    expect(backend.calls, isEmpty);
    await _settle();
    expect((await b.items()).any((i) => i.checked), isFalse);

    a.transport.offline = false;
    await a.repo.catchUp();
    await _settle();
    expect(backend.calls, [
      'PATCH /l1/items/${ids[2]}',
      'PATCH /l1/items/${ids[0]}',
      'PATCH /l1/items/${ids[2]}',
    ]);
    expect(await a.repo.pendingCount(), 0);
    expect((await b.items()).map((i) => i.checked), [true, false, false]);
  });

  test('an item added offline is sent on catch-up; remove cancels a queued add',
      () async {
    await a.repo.activeListId();
    a.transport.offline = true;
    await a.repo.add('মাছ', 'দুই কেজি', null);
    await a.repo.add('লবণ', null, null);
    final salt = (await a.items()).last.id;
    await a.repo.remove(salt);
    expect(await a.repo.pendingCount(), 1);
    a.transport.offline = false;
    await a.repo.catchUp();
    await _settle();
    expect((await b.items()).map((i) => i.name), ['মাছ']);
    expect(backend.calls, ['POST /l1/items']);
  });

  test('catch-up pulls what was missed while the socket was down', () async {
    await a.repo.activeListId();
    backend.items['x1'] = {
      'id': 'x1',
      'listId': 'l1',
      'name': 'পেঁয়াজ',
      'qtyText': null,
      'estPricePaisa': 6000,
      'addedBy': 'ub',
      'checkedBy': null,
      'checkedAt': null,
      'position': 0,
      'updatedAt': DateTime.utc(2026, 11, 1, 9).toIso8601String(),
    };
    await a.repo.catchUp();
    expect((await a.items()).single.name, 'পেঁয়াজ');
    backend.items.clear();
    await a.repo.catchUp();
    expect(await a.items(), isEmpty);
  });

  test('to-expense: sum of checked estimates, names as the note', () async {
    await a.repo.activeListId();
    await a.repo.add('চাল', '৫ কেজি', 35000);
    await a.repo.add('ডাল', null, 26000);
    await a.repo.add('ইলিশ', null, 280000);
    await a.repo.add('নুন', null, null);
    final ids = [for (final i in await a.items()) i.id];
    await a.repo.toggle(ids[0]);
    await a.repo.toggle(ids[1]);
    await a.repo.toggle(ids[3]); // no price: counts as 0
    final d = await a.repo.toExpenseDraft('l1');
    expect(d.amountPaisa, 61000);
    expect(d.note, 'চাল, ডাল, নুন');
    expect(d.categoryKey, 'bazaar');
  });

  test('finishing a list archives it and keeps the last 10 archived', () async {
    await a.db.batch((bt) {
      for (var i = 0; i < 12; i++) {
        bt.insert(
          a.db.shoppingLists,
          ShoppingListsCompanion.insert(id: 'old$i', familyId: 'f1', name: 'n'),
        );
      }
    });
    for (var i = 0; i < 12; i++) {
      await a.repo.finishList('old$i');
    }
    final left = await a.db.select(a.db.shoppingLists).get();
    expect(left.where((l) => l.archivedAt != null), hasLength(10));
    expect(left.map((l) => l.id), isNot(contains('old0')));
    expect(left.map((l) => l.id), contains('old11'));
  });

  group('splitter', () {
    test('name and quantity words', () {
      expect(
        splitShoppingText('চাল দুই কেজি'),
        const SplitItem('চাল', 'দুই কেজি'),
      );
      expect(splitShoppingText('ডাল ২ কেজি'), const SplitItem('ডাল', '২ কেজি'));
      expect(splitShoppingText('২ কেজি আলু'), const SplitItem('আলু', '২ কেজি'));
      expect(
        splitShoppingText('তেল এক লিটার'),
        const SplitItem('তেল', 'এক লিটার'),
      );
      expect(
        splitShoppingText('কাঁচা মরিচ আধা কেজি'),
        const SplitItem('কাঁচা মরিচ', 'আধা কেজি'),
      );
      expect(splitShoppingText('ডিম ১ ডজন'), const SplitItem('ডিম', '১ ডজন'));
      expect(splitShoppingText('চিনি কেজি'), const SplitItem('চিনি', 'কেজি'));
      expect(splitShoppingText('লবণ'), const SplitItem('লবণ', null));
      expect(splitShoppingText('  '), const SplitItem('', null));
    });
  });
}
