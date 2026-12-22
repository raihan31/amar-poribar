import 'package:drift/drift.dart';

/// Money entries. Synced between devices and the server by HLC (SRS FR-SYNC-02, §4.3.1).
/// Amounts are integer paisa. A delete is a tombstone: [deletedAt] set with a newer [hlc].
@TableIndex.sql(
  'CREATE INDEX txn_family_time ON transactions (family_id, occurred_at DESC, id DESC)',
)
class Transactions extends Table {
  TextColumn get id => text()();
  TextColumn get type => text()(); // expense | income | transfer
  IntColumn get amountPaisa => integer()();
  IntColumn get feePaisa => integer().withDefault(const Constant(0))();
  TextColumn get occurredAt => text()(); // ISO-8601 with offset
  TextColumn get categoryId => text().nullable()();
  TextColumn get accountId => text().nullable()();
  TextColumn get note => text().nullable()();
  TextColumn get counterparty => text().nullable()();
  TextColumn get trxId => text().nullable()();
  TextColumn get source => text().withDefault(const Constant('manual'))();
  BoolColumn get isPrivate => boolean().withDefault(const Constant(false))();
  TextColumn get deletedAt => text().nullable()();
  TextColumn get hlc => text()();

  /// Family the row belongs to ('' until a family is known; migrated to the active family).
  TextColumn get familyId => text().withDefault(const Constant(''))();
  TextColumn get splitGroupId => text().nullable()();
  TextColumn get attachmentKey => text().nullable()();
  TextColumn get paidByUserId => text().nullable()();
  TextColumn get createdBy => text().nullable()();

  /// Position in this device's own change log, bumped on every local write and every merge. Sync
  /// cursors (per peer, and for the server) page by this, not by HLC, because HLCs are assigned by
  /// different devices and an entry made offline can carry an HLC older than what a peer already holds.
  IntColumn get localSeq => integer().withDefault(const Constant(0))();

  @override
  Set<Column> get primaryKey => {id};
}

/// Read-only copy of the family's categories, pulled from the API (admins manage them over REST).
class CachedCategories extends Table {
  TextColumn get id => text()();
  TextColumn get key => text()();
  TextColumn get kind => text()();
  TextColumn get nameEn => text()();
  TextColumn get nameBn => text()();
  TextColumn get icon => text().nullable()();
  BoolColumn get isHidden => boolean().withDefault(const Constant(false))();

  @override
  Set<Column> get primaryKey => {id};
}

/// Read-only copy of the family's accounts, pulled from the API.
class CachedAccounts extends Table {
  TextColumn get id => text()();
  TextColumn get name => text()();
  TextColumn get type => text()();
  IntColumn get balancePaisa => integer().withDefault(const Constant(0))();
  TextColumn get ownerUserId => text().nullable()();
  BoolColumn get archived => boolean().withDefault(const Constant(false))();
  IntColumn get openingBalancePaisa =>
      integer().withDefault(const Constant(0))();

  @override
  Set<Column> get primaryKey => {id};
}

/// Read-only copy of GET /budgets for one family and month (FR-SYNC-08). A null [categoryId] is the overall budget.
class CachedBudgets extends Table {
  TextColumn get id => text()();
  TextColumn get familyId => text()();
  TextColumn get categoryId => text().nullable()();
  TextColumn get month => text()(); // YYYY-MM
  IntColumn get limitPaisa => integer()();
  IntColumn get spentPaisa => integer().withDefault(const Constant(0))();
  TextColumn get level =>
      text().withDefault(const Constant('ok'))(); // ok | warning | exceeded

  @override
  Set<Column> get primaryKey => {id};
}

class CachedMembers extends Table {
  TextColumn get userId => text()();
  TextColumn get familyId => text()();
  TextColumn get name => text()();
  TextColumn get role => text()();
  TextColumn get phoneLast3 => text().withDefault(const Constant(''))();
  IntColumn get avatarIndex => integer().withDefault(const Constant(0))();

  @override
  Set<Column> get primaryKey => {userId, familyId};
}

/// Plan limits and feature flags, one row per family.
class CachedEntitlements extends Table {
  TextColumn get familyId => text()();
  TextColumn get planCode => text()();
  IntColumn get memberLimit => integer()();
  IntColumn get aiQuotaMonth => integer()();
  IntColumn get aiUsedMonth => integer().withDefault(const Constant(0))();
  IntColumn get historyMonths => integer().nullable()();
  TextColumn get flagsJson => text().withDefault(const Constant('{}'))();

  @override
  Set<Column> get primaryKey => {familyId};
}

/// Small key/value table for local state such as this device's node id and sync high-water marks.
class Meta extends Table {
  TextColumn get key => text()();
  TextColumn get value => text()();

  @override
  Set<Column> get primaryKey => {key};
}

/// Text typed or spoken while offline, waiting to be understood by the AI once the phone is online (FR-SYNC-03).
/// A `queued` row holds the raw text; after parsing it becomes one `ready` row per proposed entry, which the
/// user still has to confirm (FR-AI-05).
class PendingEntries extends Table {
  TextColumn get id => text()();
  TextColumn get rawText => text()();

  /// Order the texts were captured in (a counter, so two entries in the same millisecond keep their order),
  /// then the position of a proposed entry within one text.
  IntColumn get queueOrder => integer()();
  IntColumn get subOrder => integer().withDefault(const Constant(0))();
  TextColumn get source =>
      text().withDefault(const Constant('ai_text'))(); // ai_text | voice
  TextColumn get createdAt => text()();
  TextColumn get status =>
      text().withDefault(const Constant('queued'))(); // queued | ready | failed
  TextColumn get draftJson => text().nullable()();
  TextColumn get error => text().nullable()();

  @override
  Set<Column> get primaryKey => {id};
}

/// Notification inbox cache (FR-NOTIF-04): everything the app told the user, kept for 90 days.
@DataClassName('InboxRow')
class InboxItems extends Table {
  TextColumn get id => text()();
  TextColumn get kind => text()();
  TextColumn get title => text()();
  TextColumn get body => text()();
  TextColumn get speechText => text().nullable()();
  TextColumn get dataJson => text().withDefault(const Constant('{}'))();
  TextColumn get createdAt => text()();
  TextColumn get readAt => text().nullable()();

  @override
  Set<Column> get primaryKey => {id};
}

/// Chat conversations (T-MOB-37, FR-CHAT-01, -04). Server-authoritative and not HLC-synced
/// (DEC-14): filled from `GET /v1/families/:id/conversations` and realtime events.
@DataClassName('ConversationRow')
class Conversations extends Table {
  TextColumn get id => text()();
  TextColumn get familyId => text()();
  TextColumn get kind => text()(); // group | direct
  TextColumn get title => text()(); // "সবাই" or the other person's name
  TextColumn get otherUserId => text().nullable()();
  TextColumn get lastMessageId => text().nullable()();
  TextColumn get lastPreview => text().withDefault(const Constant(''))();
  // text | voice | video | nudge | expense | call | system
  TextColumn get lastKind => text().withDefault(const Constant('text'))();
  TextColumn get lastAt => text().nullable()();
  IntColumn get unread => integer().withDefault(const Constant(0))();
  TextColumn get lastReadMessageId => text().nullable()();

  @override
  Set<Column> get primaryKey => {id};
}

/// The last 500 messages per conversation (FR-CHAT-06). A message still in [OutboxMessages] has
/// `id == clientId` and receipt `sending` until the server's copy replaces it.
@DataClassName('MessageRow')
@TableIndex.sql(
  'CREATE INDEX msg_conv_time ON messages (conversation_id, created_at DESC)',
)
class Messages extends Table {
  TextColumn get id => text()();
  TextColumn get conversationId => text()();
  TextColumn get clientId => text().nullable()();
  TextColumn get senderId => text()();
  TextColumn get kind => text()();
  TextColumn get body => text().nullable()();
  TextColumn get mediaId => text().nullable()();
  IntColumn get durationMs => integer().nullable()();
  TextColumn get metaJson => text().withDefault(const Constant('{}'))();
  TextColumn get createdAt => text()();
  TextColumn get deletedAt => text().nullable()();
  // sending | sent | delivered | read | failed
  TextColumn get receipt => text().withDefault(const Constant('sent'))();

  @override
  Set<Column> get primaryKey => {id};
}

/// Messages composed here that the server has not accepted yet, sent in [createdAt] order.
@DataClassName('OutboxMessageRow')
class OutboxMessages extends Table {
  TextColumn get clientId => text()();
  TextColumn get conversationId => text()();
  TextColumn get kind => text()();
  TextColumn get body => text().nullable()();
  TextColumn get localMediaPath => text().nullable()();
  IntColumn get durationMs => integer().nullable()();
  TextColumn get createdAt => text()();
  IntColumn get attempts => integer().withDefault(const Constant(0))();
  TextColumn get lastError => text().nullable()();

  @override
  Set<Column> get primaryKey => {clientId};
}

/// Downloaded voice/video files. Trimming messages never removes these rows.
@DataClassName('MediaCacheRow')
class MediaCache extends Table {
  TextColumn get mediaId => text()();
  TextColumn get localPath => text()();
  IntColumn get bytes => integer()();
  TextColumn get lastAccess => text()();

  @override
  Set<Column> get primaryKey => {mediaId};
}

/// Buzzes I sent and received (T-MOB-41, FR-NUDGE-01, -04). Server-authoritative and not
/// HLC-synced (DEC-14): rows come from the send response and realtime `nudge` / `nudge.state`
/// frames. [state] only moves forward: sent → delivered → seen → replied.
@DataClassName('NudgeLogRow')
class NudgeLog extends Table {
  TextColumn get id => text()();
  TextColumn get direction => text()(); // sent | received
  TextColumn get otherUserId => text()();
  TextColumn get phraseId => text()();
  TextColumn get phraseText => text()();
  TextColumn get intensity => text()(); // soft | medium | strong
  TextColumn get state => text()(); // sent | delivered | seen | replied
  TextColumn get reply => text().nullable()(); // coming | later | call
  TextColumn get createdAt => text()();

  @override
  Set<Column> get primaryKey => {id};
}

/// The buzz phrase catalogue (`GET /v1/nudge-phrases`), seeded with the seven SRS phrases so
/// screen 2 works offline (FR-NUDGE-01).
@DataClassName('NudgePhraseRow')
class NudgePhrases extends Table {
  TextColumn get id => text()();
  TextColumn get textBn => text()();
  TextColumn get textEn => text()();
  IntColumn get sort => integer()();

  @override
  Set<Column> get primaryKey => {id};
}

/// Shared bazaar lists of a family (FR-SHOP-01, T-MOB-63). [archivedAt] set by "তালিকা শেষ";
/// the newest 10 archived lists are kept.
@DataClassName('ShoppingListRow')
class ShoppingLists extends Table {
  TextColumn get id => text()();
  TextColumn get familyId => text()();
  TextColumn get name => text()();
  TextColumn get archivedAt => text().nullable()();

  @override
  Set<Column> get primaryKey => {id};
}

/// One line of a shopping list. Last write wins per item by [updatedAt] (ISO 8601 UTC).
@DataClassName('ShoppingItemRow')
class ShoppingItems extends Table {
  TextColumn get id => text()();
  TextColumn get listId => text()();
  TextColumn get name => text()();
  TextColumn get qtyText => text().nullable()();
  IntColumn get estPricePaisa => integer().nullable()();
  TextColumn get addedBy => text()();
  TextColumn get checkedBy => text().nullable()();
  TextColumn get checkedAt => text().nullable()();
  IntColumn get position => integer()();
  TextColumn get updatedAt => text()();

  @override
  Set<Column> get primaryKey => {id};
}

/// One dhar entry, money lent or borrowed in plain words (FR-LEND-01, T-MOB-66). [direction] is
/// `lent` (আমি পাব) or `borrowed` (আমি দেব). [date] and [dueDate] are `YYYY-MM-DD`; [settledAt]
/// and [updatedAt] are ISO 8601 UTC.
@DataClassName('DharEntryRow')
class DharEntries extends Table {
  TextColumn get id => text()();
  TextColumn get familyId => text()();
  TextColumn get direction => text()();
  TextColumn get personName => text()();
  TextColumn get personPhone => text().nullable()();
  IntColumn get amountPaisa => integer()();
  TextColumn get date => text()();
  TextColumn get dueDate => text().nullable()();
  TextColumn get note => text().nullable()();
  BoolColumn get isPrivate => boolean().withDefault(const Constant(false))();
  TextColumn get createdBy => text()();
  TextColumn get settledAt => text().nullable()();
  TextColumn get updatedAt => text()();

  @override
  Set<Column> get primaryKey => {id};
}

/// A part payment of a dhar entry (FR-LEND-02). [date] is `YYYY-MM-DD`.
@DataClassName('DharRepaymentRow')
class DharRepayments extends Table {
  TextColumn get id => text()();
  TextColumn get dharId => text()();
  IntColumn get amountPaisa => integer()();
  TextColumn get date => text()();

  @override
  Set<Column> get primaryKey => {id};
}
