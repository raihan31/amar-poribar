import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:http/http.dart' as http;
import 'package:workmanager/workmanager.dart';

import '../../features/chat/data/local_chat_repository.dart';
import '../api/api_client.dart';
import '../api/api_transport.dart';
import '../auth/session_manager.dart';
import '../auth/token_store.dart';
import '../database/database.dart';
import '../database/local_store.dart';
import 'pending_queue.dart';
import 'reference_data_sync.dart';
import 'sync_service.dart';

const kPeriodicSyncName = 'ap.sync.periodic';
const kPeriodicSyncTask = 'ap.sync';

/// A background run gives up after this long (T-MOB-48 step 4).
const kBackgroundBudget = Duration(minutes: 8);

/// `Meta` key the worker sets when the server refused the session; the app shows F6 on next start.
const kSessionExpiredMeta = 'session_expired';

/// What one background run needs. The real dispatcher builds it from the device database and the
/// keystore; tests pass in-memory fakes.
class BackgroundSyncJob {
  final LocalStore store;
  final ApiClient api;

  /// Sends queued chat messages; a no-op when the chat outbox is not wired.
  final Future<void> Function() flushOutbox;
  const BackgroundSyncJob({
    required this.store,
    required this.api,
    this.flushOutbox = _noop,
  });
}

Future<void> _noop() async {}

/// One background pass: reference data, ledger sync, chat outbox, queued AI items.
/// Returns true on success, false to ask WorkManager for a retry with back-off (network trouble),
/// and true on auth expiry after writing `Meta('session_expired')=1` (retrying would not help).
Future<bool> runBackgroundSync(BackgroundSyncJob job) async {
  final store = job.store;
  try {
    var familyId = await store.getMeta('active_family');
    if (familyId == null || familyId.isEmpty) {
      final families = await job.api.families();
      if (families.isEmpty) return true;
      familyId = families.first.id;
    }
    // Reference data first so offline screens stay fresh even when the ledger sync is busy.
    final refErrors = await ReferenceDataSync(job.api, store).refresh(familyId);
    if (refErrors.any((e) => e.contains('401'))) {
      throw ApiException(401, 'unauthorized');
    }
    final summary = await SyncService(store, job.api).run(familyId);
    switch (summary.outcome) {
      case SyncOutcome.unauthorized:
        return await _expired(store);
      case SyncOutcome.offline:
      case SyncOutcome.error:
        return false;
      case SyncOutcome.busy:
        return true; // the app is syncing right now
      case SyncOutcome.ok:
        break;
    }
    await job.flushOutbox();
    await PendingQueue(store, job.api).process(familyId);
    return true;
  } on ApiException catch (e) {
    if (e.isUnauthorized) return await _expired(store);
    return false;
  } catch (_) {
    return false;
  }
}

Future<bool> _expired(LocalStore store) async {
  await store.setMeta(kSessionExpiredMeta, '1');
  return true;
}

/// WorkManager entry point (runs in its own isolate, no Riverpod).
@pragma('vm:entry-point')
void callbackDispatcher() {
  Workmanager().executeTask((task, input) async {
    WidgetsFlutterBinding.ensureInitialized();
    final db = await AppDatabase.open();
    try {
      final store = await LocalStore.open(db);
      final client = http.Client();
      final session = SessionManager(
        store: SecureTokenStore(),
        refresh: (r) => refreshTokens(client, kApiUrl, r),
      );
      final api = ApiClient(client: client, session: session);
      final chat = LocalChatRepository(
        db,
        api.comms,
        events: const Stream.empty(),
        myUserId: () async => null,
        familyId: await store.getMeta('active_family'),
      );
      try {
        return await runBackgroundSync(
          BackgroundSyncJob(
            store: store,
            api: api,
            flushOutbox: chat.flushOutbox,
          ),
        ).timeout(kBackgroundBudget, onTimeout: () => false);
      } finally {
        chat.dispose();
        session.dispose();
      }
    } finally {
      await db.close();
    }
  });
}

/// The part of WorkManager the scheduler uses, so tests can record calls.
abstract class BackgroundRegistrar {
  Future<void> registerPeriodic();
  Future<void> cancelAll();
}

class WorkmanagerRegistrar implements BackgroundRegistrar {
  bool _ready = false;

  Future<void> _init() async {
    if (_ready) return;
    await Workmanager().initialize(callbackDispatcher);
    _ready = true;
  }

  /// Every 15 minutes while a network is connected; an existing registration is kept.
  @override
  Future<void> registerPeriodic() async {
    await _init();
    await Workmanager().registerPeriodicTask(
      kPeriodicSyncName,
      kPeriodicSyncTask,
      frequency: const Duration(minutes: 15),
      constraints: Constraints(networkType: NetworkType.connected),
      existingWorkPolicy: ExistingPeriodicWorkPolicy.keep,
    );
  }

  @override
  Future<void> cancelAll() async {
    await _init();
    await Workmanager().cancelAll();
  }
}
