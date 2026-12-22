import 'package:amar_poribar/data/database/database.dart';
import 'package:drift/drift.dart' show OrderingTerm, Value;
import 'package:drift_dev/api/migrations_native.dart';
import 'package:flutter_test/flutter_test.dart';

import 'generated/schema.dart';
import 'generated/schema_v7.dart' as v7;

void main() {
  late SchemaVerifier verifier;
  setUpAll(() => verifier = SchemaVerifier(GeneratedHelper()));

  test('v7 to v8 creates the buzz tables, seeds phrases, keeps old rows',
      () async {
    final schema = await verifier.schemaAt(7);
    final old = v7.DatabaseAtV7(schema.newConnection());
    await old.customStatement(
      "INSERT INTO meta (key, value) VALUES ('active_family', 'fam1')",
    );
    await old.customStatement(
      'INSERT INTO conversations (id, family_id, kind, title) '
      "VALUES ('c1', 'fam1', 'group', 'সবাই')",
    );
    await old.customStatement(
      'INSERT INTO messages (id, conversation_id, sender_id, kind, created_at) '
      "VALUES ('m1', 'c1', 'u1', 'text', '2026-11-01T00:00:00.000Z')",
    );
    await old.close();

    final db = AppDatabase(schema.newConnection());
    await verifier.migrateAndValidate(db, 8);
    await db.close();

    final db2 = AppDatabase(schema.newConnection());
    addTearDown(db2.close);
    expect((await db2.select(db2.meta).get()).single.value, 'fam1');
    expect((await db2.select(db2.conversations).get()).single.title, 'সবাই');
    expect((await db2.select(db2.messages).get()).single.id, 'm1');

    // The seven SRS phrases are there for the offline buzz screen, in catalogue order.
    final phrases = await (db2.select(db2.nudgePhrases)
          ..orderBy([(p) => OrderingTerm.asc(p.sort)]))
        .get();
    expect(phrases.map((p) => p.textBn), [
      'খেতে আসুন',
      'ফোন করুন',
      'বাড়ি আসুন',
      'খরচ লিখুন',
      'ওষুধ খান',
      'শুধু ডাকছি',
      'বাজেট শেষ',
    ]);
    expect(phrases.first.id, 'come_eat');
    expect(phrases.last.id, 'budget_over');

    await db2.into(db2.nudgeLog).insert(
          NudgeLogCompanion.insert(
            id: 'n1',
            direction: 'sent',
            otherUserId: 'u-ammu',
            phraseId: 'come_eat',
            phraseText: 'খেতে আসুন',
            intensity: 'medium',
            state: 'sent',
            createdAt: '2026-11-01T00:00:00.000Z',
          ),
        );
    final n = (await db2.select(db2.nudgeLog).get()).single;
    expect(n.state, 'sent');
    expect(n.reply, isNull);

    // Seeding again (a fresh install runs it from onCreate) never duplicates or overwrites.
    await (db2.update(db2.nudgePhrases)..where((p) => p.id.equals('come_eat')))
        .write(const NudgePhrasesCompanion(textBn: Value('খেতে এসো')));
    await db2.seedNudgePhrases();
    expect(await db2.select(db2.nudgePhrases).get(), hasLength(7));
    expect(
      (await (db2.select(db2.nudgePhrases)
                ..where((p) => p.id.equals('come_eat')))
              .getSingle())
          .textBn,
      'খেতে এসো',
    );
  });

  test('a fresh database has the seeded phrases', () async {
    final db = AppDatabase.memory();
    addTearDown(db.close);
    expect(await db.select(db.nudgePhrases).get(), hasLength(7));
  });
}
