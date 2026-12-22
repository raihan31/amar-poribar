import 'package:amar_poribar/data/database/database.dart';
import 'package:drift_dev/api/migrations_native.dart';
import 'package:flutter_test/flutter_test.dart';

import 'generated/schema.dart';
import 'generated/schema_v6.dart' as v6;

void main() {
  late SchemaVerifier verifier;
  setUpAll(() => verifier = SchemaVerifier(GeneratedHelper()));

  test('v6 to v7 creates the messaging tables and keeps old rows', () async {
    final schema = await verifier.schemaAt(6);
    final old = v6.DatabaseAtV6(schema.newConnection());
    await old.customStatement(
      "INSERT INTO meta (key, value) VALUES ('active_family', 'fam1')",
    );
    await old.customStatement(
      'INSERT INTO inbox_items (id, kind, title, body, created_at) '
      "VALUES ('i1', 'budget', 't', 'b', '2026-11-01T00:00:00Z')",
    );
    await old.close();

    final db = AppDatabase(schema.newConnection());
    await verifier.migrateAndValidate(db, 7);
    await db.close();

    final db2 = AppDatabase(schema.newConnection());
    addTearDown(db2.close);
    expect((await db2.select(db2.meta).get()).single.value, 'fam1');
    expect((await db2.select(db2.inboxItems).get()).single.id, 'i1');

    await db2.into(db2.conversations).insert(
          ConversationsCompanion.insert(
            id: 'c1',
            familyId: 'fam1',
            kind: 'group',
            title: 'সবাই',
          ),
        );
    final c = (await db2.select(db2.conversations).get()).single;
    expect(c.unread, 0);
    expect(c.lastPreview, '');
    expect(c.lastKind, 'text');

    await db2.into(db2.messages).insert(
          MessagesCompanion.insert(
            id: 'm1',
            conversationId: 'c1',
            senderId: 'u1',
            kind: 'text',
            createdAt: '2026-11-01T00:00:00.000Z',
          ),
        );
    final m = (await db2.select(db2.messages).get()).single;
    expect(m.receipt, 'sent');
    expect(m.metaJson, '{}');

    await db2.into(db2.outboxMessages).insert(
          OutboxMessagesCompanion.insert(
            clientId: 'k1',
            conversationId: 'c1',
            kind: 'text',
            createdAt: '2026-11-01T00:00:00.000Z',
          ),
        );
    expect((await db2.select(db2.outboxMessages).get()).single.attempts, 0);

    await db2.into(db2.mediaCache).insert(
          MediaCacheCompanion.insert(
            mediaId: 'md1',
            localPath: '/x',
            bytes: 10,
            lastAccess: '2026-11-01T00:00:00.000Z',
          ),
        );
    expect((await db2.select(db2.mediaCache).get()).single.bytes, 10);

    final idx = await db2
        .customSelect(
          "SELECT name FROM sqlite_master WHERE type='index' AND name='msg_conv_time'",
        )
        .get();
    expect(idx, hasLength(1));
  });
}
