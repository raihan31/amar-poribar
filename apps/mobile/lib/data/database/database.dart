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
    NudgeLog,
    NudgePhrases,
    ShoppingLists,
    ShoppingItems,
    DharEntries,
    DharRepayments,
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
  int get schemaVersion => 10;

  @override
  MigrationStrategy get migration => MigrationStrategy(
        onCreate: (m) async {
          await m.createAll();
          await seedNudgePhrases();
        },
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
          if (from < 8) {
            await m.createTable(nudgeLog);
            await m.createTable(nudgePhrases);
            await seedNudgePhrases();
          }
          if (from < 9) {
            await m.createTable(shoppingLists);
            await m.createTable(shoppingItems);
          }
          if (from < 10) {
            await m.createTable(dharEntries);
            await m.createTable(dharRepayments);
          }
        },
      );

  /// Adds the seven buzz phrases of FR-NUDGE-01 (the server catalogue's ids, T-COMM-08) unless a
  /// row with that id is already there, so the buzz screen works before the first refresh.
  Future<void> seedNudgePhrases() async {
    await batch((b) {
      b.insertAll(
        nudgePhrases,
        [
          for (final (i, p) in kNudgePhraseSeeds.indexed)
            NudgePhrasesCompanion.insert(
              id: p.$1,
              textBn: p.$2,
              textEn: p.$3,
              sort: i + 1,
            ),
        ],
        mode: InsertMode.insertOrIgnore,
      );
    });
  }
}

/// `(id, textBn, textEn)` of the seeded buzz phrases, in catalogue order (SRS FR-NUDGE-01;
/// ids and English text as `apps/api/drizzle/0024_comms_seed_phrases.sql`).
const List<(String, String, String)> kNudgePhraseSeeds = [
  ('come_eat', 'খেতে আসুন', 'Come and eat'),
  ('call_me', 'ফোন করুন', 'Please call'),
  ('come_home', 'বাড়ি আসুন', 'Come home'),
  ('log_expense', 'খরচ লিখুন', 'Log your spending'),
  ('take_medicine', 'ওষুধ খান', 'Take your medicine'),
  ('just_calling', 'শুধু ডাকছি', 'Just thinking of you'),
  ('budget_over', 'বাজেট শেষ', 'Budget is over'),
];
