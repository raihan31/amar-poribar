import 'package:amar_poribar/data/database/database.dart';
import 'package:drift_dev/api/migrations_native.dart';
import 'package:flutter_test/flutter_test.dart';

import 'generated/schema.dart';
import 'generated/schema_v8.dart' as v8;

void main() {
  late SchemaVerifier verifier;
  setUpAll(() => verifier = SchemaVerifier(GeneratedHelper()));

  test('v8 to v9 adds the shopping tables and keeps old rows', () async {
    final schema = await verifier.schemaAt(8);
    final old = v8.DatabaseAtV8(schema.newConnection());
    await old.customStatement(
      "INSERT INTO meta (key, value) VALUES ('active_family', 'fam1')",
    );
    await old.customStatement(
      'INSERT INTO conversations (id, family_id, kind, title) '
      "VALUES ('c1', 'fam1', 'group', 'সবাই')",
    );
    await old.close();

    final db = AppDatabase(schema.newConnection());
    await verifier.migrateAndValidate(db, 9);
    await db.close();

    final db2 = AppDatabase(schema.newConnection());
    addTearDown(db2.close);
    expect((await db2.select(db2.meta).get()).single.value, 'fam1');
    expect((await db2.select(db2.conversations).get()).single.title, 'সবাই');

    await db2.into(db2.shoppingLists).insert(
          ShoppingListsCompanion.insert(
            id: 'l1',
            familyId: 'fam1',
            name: 'বাজার',
          ),
        );
    await db2.into(db2.shoppingItems).insert(
          ShoppingItemsCompanion.insert(
            id: 'i1',
            listId: 'l1',
            name: 'চাল',
            addedBy: 'u1',
            position: 0,
            updatedAt: '2026-11-01T00:00:00.000Z',
          ),
        );
    final item = (await db2.select(db2.shoppingItems).get()).single;
    expect(item.qtyText, isNull);
    expect(item.estPricePaisa, isNull);
    expect(item.checkedAt, isNull);
    expect(
      (await db2.select(db2.shoppingLists).get()).single.archivedAt,
      isNull,
    );
  });

  test('a fresh database has the shopping tables', () async {
    final db = AppDatabase.memory();
    addTearDown(db.close);
    expect(await db.select(db.shoppingItems).get(), isEmpty);
    expect(await db.select(db.shoppingLists).get(), isEmpty);
  });
}
