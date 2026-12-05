import 'dart:io';

import 'package:drift/drift.dart';
import 'package:drift/native.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

import 'tables.dart';

part 'database.g.dart';

@DriftDatabase(
  tables: [
    Transactions,
    CachedCategories,
    CachedAccounts,
    CachedBudgets,
    CachedMembers,
    CachedEntitlements,
    Meta,
    PendingEntries,
    InboxItems,
    Conversations,
    Messages,
    OutboxMessages,
    MediaCache,
  ],
)
class AppDatabase extends _$AppDatabase {
  AppDatabase(super.e);

  /// In-memory database for tests.
  factory AppDatabase.memory() => AppDatabase(NativeDatabase.memory());

  /// On-device database file.
  static Future<AppDatabase> open() async {
    final dir = await getApplicationDocumentsDirectory();
    return AppDatabase(
      NativeDatabase.createInBackground(
        File(p.join(dir.path, 'amar_poribar.db')),
      ),
    );
  }

  @override
  int get schemaVersion => 7;

  @override
  MigrationStrategy get migration => MigrationStrategy(
        onCreate: (m) => m.createAll(),
        onUpgrade: (m, from, to) async {
          if (from < 2) await m.addColumn(transactions, transactions.localSeq);
          if (from < 3) await m.createTable(pendingEntries);
          if (from < 4) {
            await m.createTable(cachedBudgets);
            await m.createTable(cachedMembers);
            await m.createTable(cachedEntitlements);
            await m.addColumn(cachedAccounts, cachedAccounts.balancePaisa);
            await m.addColumn(cachedAccounts, cachedAccounts.ownerUserId);
            await m.addColumn(cachedAccounts, cachedAccounts.archived);
            await m.addColumn(
              cachedAccounts,
              cachedAccounts.openingBalancePaisa,
            );
          }
          if (from < 5) {
            await m.addColumn(transactions, transactions.familyId);
            await m.addColumn(transactions, transactions.splitGroupId);
            await m.addColumn(transactions, transactions.attachmentKey);
            await m.addColumn(transactions, transactions.paidByUserId);
            await m.addColumn(transactions, transactions.createdBy);
            await m.createIndex(txnFamilyTime);
            await customStatement(
              "UPDATE transactions SET family_id = COALESCE((SELECT value FROM meta WHERE key='active_family'), '') WHERE family_id=''",
            );
          }
          if (from < 6) await m.createTable(inboxItems);
          if (from < 7) {
            await m.createTable(conversations);
            await m.createTable(messages);
            await m.createTable(outboxMessages);
            await m.createTable(mediaCache);
            // IF NOT EXISTS: tables are created with IF NOT EXISTS too, so a step that runs
            // again (an older schema test migrating to v6, then reopening at v7) stays harmless.
            await customStatement(
              'CREATE INDEX IF NOT EXISTS msg_conv_time '
              'ON messages (conversation_id, created_at DESC)',
            );
          }
        },
      );
}
