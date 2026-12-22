import 'package:amar_poribar/data/database/database.dart';
import 'package:drift_dev/api/migrations_native.dart';
import 'package:flutter_test/flutter_test.dart';

import 'generated/schema.dart';
import 'generated/schema_v9.dart' as v9;

void main() {
  late SchemaVerifier verifier;
  setUpAll(() => verifier = SchemaVerifier(GeneratedHelper()));

  test('v9 to v10 adds the dhar tables and keeps old rows', () async {
    final schema = await verifier.schemaAt(9);
    final old = v9.DatabaseAtV9(schema.newConnection());
    await old.customStatement(
      "INSERT INTO meta (key, value) VALUES ('active_family', 'fam1')",
    );
    await old.customStatement(
      "INSERT INTO shopping_lists (id, family_id, name) VALUES ('l1', 'fam1', 'বাজার')",
    );
    await old.close();

    final db = AppDatabase(schema.newConnection());
    await verifier.migrateAndValidate(db, 10);
    await db.close();

    final db2 = AppDatabase(schema.newConnection());
    addTearDown(db2.close);
    expect((await db2.select(db2.meta).get()).single.value, 'fam1');
    expect((await db2.select(db2.shoppingLists).get()).single.name, 'বাজার');

    await db2.into(db2.dharEntries).insert(
          DharEntriesCompanion.insert(
            id: 'd1',
            familyId: 'fam1',
            direction: 'lent',
            personName: 'রফিক ভাই',
            amountPaisa: 1200000,
            date: '2026-10-01',
            createdBy: 'u1',
            updatedAt: '2026-10-01T00:00:00.000Z',
          ),
        );
    await db2.into(db2.dharRepayments).insert(
          DharRepaymentsCompanion.insert(
            id: 'r1',
            dharId: 'd1',
            amountPaisa: 200000,
            date: '2026-10-10',
          ),
        );
    final e = (await db2.select(db2.dharEntries).get()).single;
    expect(e.isPrivate, isFalse);
    expect(e.dueDate, isNull);
    expect(e.settledAt, isNull);
    expect((await db2.select(db2.dharRepayments).get()).single.dharId, 'd1');
  });

  test('a fresh database has the dhar tables', () async {
    final db = AppDatabase.memory();
    addTearDown(db.close);
    expect(await db.select(db.dharEntries).get(), isEmpty);
    expect(await db.select(db.dharRepayments).get(), isEmpty);
  });
}
