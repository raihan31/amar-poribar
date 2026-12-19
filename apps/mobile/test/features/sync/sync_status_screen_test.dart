import 'package:amar_poribar/app/redirects.dart';
import 'package:amar_poribar/core/permissions/permission_gate.dart';
import 'package:amar_poribar/data/sync/peer_sync_engine.dart';
import 'package:amar_poribar/data/sync/sync_state.dart';
import 'package:amar_poribar/features/home/state/home_providers.dart';
import 'package:amar_poribar/features/sync/data/sync_status_repository.dart';
import 'package:amar_poribar/features/sync/state/sync_status_providers.dart';
import 'package:amar_poribar/features/sync/ui/sync_status_screen.dart';
import 'package:amar_poribar/ui/big_button.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import '../../helpers/pump_app.dart';

class _AllowGate extends PermissionGate {
  @override
  Future<PermissionResult> ensure(
    PermissionKind kind,
    BuildContext context,
  ) async =>
      PermissionResult.granted;
}

List<Override> _rig(
  FakeSyncStatusRepository repo, {
  SyncState state = const SyncState(),
}) =>
    [
      syncStatusRepositoryProvider.overrideWithValue(repo),
      syncStateProvider.overrideWith((ref) => SyncStateNotifier(state)),
      permissionGateProvider.overrideWithValue(_AllowGate()),
      // 12:00 UTC = 18:00 in Dhaka.
      homeClockProvider.overrideWithValue(() => DateTime.utc(2026, 11, 9, 12)),
    ];

Future<void> _settle(WidgetTester t) async {
  await t.pump();
  await t.pump(const Duration(milliseconds: 50));
}

void main() {
  testWidgets('AC-25: offline text with the pending count, sync disabled',
      (t) async {
    await pumpApp(
      t,
      const SyncStatusScreen(),
      overrides: _rig(
        FakeSyncStatusRepository(),
        state: const SyncState(status: SyncStatus.offline, pendingCount: 3),
      ),
    );
    await _settle(t);
    expect(find.text('অফলাইনে আছেন · ৩টি খরচ জমা আছে'), findsOneWidget);
    expect(
      find.text('কোনো তথ্য হারাবে না। ইন্টারনেট এলে নিজে থেকেই যাবে।'),
      findsOneWidget,
    );
    final btn = find.byType(BigButton);
    expect(t.widget<BigButton>(btn).onPressed, isNull);
    expect(t.widget<BigButton>(btn).label, 'এখনই সিঙ্ক করুন');
    expect(t.getSize(btn).height, 64);
  });

  testWidgets('online: all good with relative last-sync words, button works',
      (t) async {
    final repo = FakeSyncStatusRepository();
    await pumpApp(
      t,
      const SyncStatusScreen(),
      overrides: _rig(
        repo,
        // 03:00 UTC = 09:00 in Dhaka, same day.
        state: SyncState(lastSyncedAt: DateTime.utc(2026, 11, 9, 3)),
      ),
    );
    await _settle(t);
    expect(find.text('সব ঠিক আছে · শেষ সিঙ্ক আজ সকাল'), findsOneWidget);
    await t.tap(find.text('এখনই সিঙ্ক করুন'));
    await _settle(t);
    expect(repo.syncNowCalls, 1);
  });

  testWidgets('nearby: switch, auth code confirm and sync', (t) async {
    final repo = FakeSyncStatusRepository(
      nearby: const [
        NearbyDevice('e1', 'আম্মুর ফোন', '4821', NearbyStatus.asking),
        NearbyDevice('e2', 'দাদির ফোন', '', NearbyStatus.searching),
        NearbyDevice('e3', 'ভাইয়ার ফোন', '', NearbyStatus.synced),
      ],
      nearbyOn: true,
    );
    await pumpApp(t, const SyncStatusScreen(), overrides: _rig(repo));
    await _settle(t);
    expect(find.text('কোড 4821 মিলছে?'), findsOneWidget);
    expect(find.text('খুঁজছে…'), findsWidgets);
    expect(find.text('সিঙ্ক হয়েছে'), findsOneWidget);

    await t.tap(find.text('হ্যাঁ'));
    await _settle(t);
    expect(repo.answers['e1'], isTrue);
    expect(find.text('সংযুক্ত'), findsOneWidget);

    await t.tap(find.text('সিঙ্ক করুন').first);
    await _settle(t);
    expect(repo.syncedWith, ['e1']);
  });

  testWidgets('nearby switch turns the repository on', (t) async {
    final repo = FakeSyncStatusRepository();
    await pumpApp(t, const SyncStatusScreen(), overrides: _rig(repo));
    await _settle(t);
    await t.tap(find.byType(Switch));
    await _settle(t);
    expect(repo.nearbyOn, isTrue);
  });

  testWidgets('queued AI tiles: queued, ready (view opens the draft), delete',
      (t) async {
    final repo = FakeSyncStatusRepository(
      queued: const [
        QueuedAiItem('q1', 'বাজার আটশো টাকা', QueuedAiStatus.queued),
        QueuedAiItem('q2', 'রিকশা ৫০', QueuedAiStatus.ready),
        QueuedAiItem('q3', 'ওষুধ', QueuedAiStatus.failed, 'quota'),
      ],
    );
    final router = GoRouter(
      routes: [
        GoRoute(
          path: '/',
          builder: (_, __) => const SyncStatusScreen(),
        ),
        GoRoute(
          path: Routes.add,
          builder: (_, __) => const Scaffold(body: Text('ADD')),
        ),
      ],
    );
    await pumpApp(t, const SizedBox(), overrides: _rig(repo), router: router);
    await _settle(t);
    expect(
      find.text('কথা থেকে খসড়া: ইন্টারনেট এলে বুঝে নেব'),
      findsOneWidget,
    );
    expect(
      find.text('দেখুন'),
      findsNWidgets(2),
    ); // chip + button of the ready tile

    await t.tap(find.widgetWithText(TextButton, 'দেখুন'));
    await t.pumpAndSettle();
    expect(find.text('ADD'), findsOneWidget);
    router.pop();
    await t.pumpAndSettle();

    await t.tap(find.widgetWithText(TextButton, 'মুছুন').first);
    await _settle(t);
    expect(
      find.text('কথা থেকে খসড়া: ইন্টারনেট এলে বুঝে নেব'),
      findsNothing,
    );
  });

  testWidgets('rejected rows: plain reasons, fix and delete', (t) async {
    final repo = FakeSyncStatusRepository(
      rejected: const [
        RejectedRow('r1', 'duplicate_trx_id'),
        RejectedRow('r2', 'forbidden'),
        RejectedRow('r3', 'unknown_reference'),
      ],
    );
    await pumpApp(t, const SyncStatusScreen(), overrides: _rig(repo));
    await _settle(t);
    expect(
      find.text('এই লেনদেনের নম্বর আগেই আছে, তাই আবার নেওয়া হয়নি।'),
      findsOneWidget,
    );
    expect(find.text('ঠিক করুন'), findsNWidgets(3));
    await t.tap(find.text('মুছুন').first);
    await _settle(t);
    expect(find.text('ঠিক করুন'), findsNWidgets(2));
  });

  testWidgets('last result in words', (t) async {
    final repo = FakeSyncStatusRepository(last: const LastSyncResult(2, 5));
    await pumpApp(t, const SyncStatusScreen(), overrides: _rig(repo));
    await _settle(t);
    expect(find.text('শেষ সিঙ্কের ফলাফল'), findsOneWidget);
    expect(find.text('২ পাঠানো হয়েছে, ৫ এসেছে'), findsOneWidget);
  });
}
