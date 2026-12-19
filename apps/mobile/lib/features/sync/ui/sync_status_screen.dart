import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../app/redirects.dart';
import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money_format.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/permissions/permission_gate.dart';
import '../../../core/theme/tokens.dart';
import '../../../data/sync/peer_sync_engine.dart' show NearbyDevice;
import '../../../data/sync/sync_state.dart';
import '../../../l10n/gen/app_localizations.dart';
import '../../../ui/app_header.dart';
import '../../../ui/big_button.dart';
import '../../home/state/home_providers.dart';
import '../data/sync_status_repository.dart';
import '../state/sync_status_providers.dart';
import 'widgets/nearby_device_tile.dart';
import 'widgets/queued_ai_tile.dart';

/// F4: is my data safe and synced? Board: SyncStatus.dc.html. Route `/sync`
/// (FR-SYNC-03, -04, -07; AC-25).
class SyncStatusScreen extends ConsumerStatefulWidget {
  const SyncStatusScreen({super.key});

  @override
  ConsumerState<SyncStatusScreen> createState() => _SyncStatusScreenState();
}

class _SyncStatusScreenState extends ConsumerState<SyncStatusScreen> {
  late bool _nearbyOn;
  String? _nearbyError;

  @override
  void initState() {
    super.initState();
    _nearbyOn = ref.read(syncStatusRepositoryProvider).nearbyOn;
  }

  Future<void> _toggleNearby(bool on) async {
    final repo = ref.read(syncStatusRepositoryProvider);
    if (on) {
      final allowed = await ref
          .read(permissionGateProvider)
          .ensure(PermissionKind.nearby, context);
      if (!mounted) return;
      if (!allowed.isGranted) {
        setState(() => _nearbyError = context.l10n.sync_nearby_failed);
        return;
      }
    }
    final ok = await repo.setNearby(on);
    if (!mounted) return;
    setState(() {
      _nearbyOn = on && ok;
      _nearbyError = on && !ok ? context.l10n.sync_nearby_failed : null;
    });
    ref.invalidate(nearbyDevicesProvider);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final repo = ref.watch(syncStatusRepositoryProvider);
    final sync = ref.watch(syncStateProvider);
    final style = ref.watch(numeralStyleProvider);
    final queued =
        ref.watch(queuedAiProvider).valueOrNull ?? const <QueuedAiItem>[];
    final rejected =
        ref.watch(rejectedRowsProvider).valueOrNull ?? const <RejectedRow>[];
    final last = ref.watch(lastSyncResultProvider).valueOrNull;
    final devices =
        ref.watch(nearbyDevicesProvider).valueOrNull ?? const <NearbyDevice>[];
    final offline = sync.status == SyncStatus.offline;
    final busy = sync.status == SyncStatus.syncing;
    final now = dhakaNow(ref.watch(homeClockProvider));

    final headline = switch (sync.status) {
      SyncStatus.offline => sync.pendingCount > 0
          ? l10n.sync_offlinePending(countText(style, sync.pendingCount))
          : l10n.sync_offlineNone,
      SyncStatus.syncing => l10n.sync_syncing,
      SyncStatus.error => l10n.sync_problem,
      SyncStatus.idle => sync.lastSyncedAt == null
          ? l10n.sync_allGoodNever
          : l10n.sync_allGood(
              lastSyncWords(
                l10n,
                dhakaNow(() => sync.lastSyncedAt!),
                now,
              ),
            ),
    };
    final ok = sync.status == SyncStatus.idle;

    return Scaffold(
      backgroundColor: AppTokens.bg,
      body: SafeArea(
        child: Column(
          children: [
            AppHeader(title: l10n.sync_title),
            Expanded(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
                children: [
                  _StatusCard(
                    headline: headline,
                    ok: ok,
                    reassure: l10n.sync_reassure,
                    button: BigButton(
                      label: l10n.sync_now,
                      icon: Icons.sync,
                      height: 64,
                      onPressed: (offline || busy) ? null : repo.syncNow,
                    ),
                  ),
                  const SizedBox(height: 20),
                  _Section(l10n.sync_nearby_title),
                  Text(
                    l10n.sync_nearby_sub,
                    style: const TextStyle(
                      fontSize: 16,
                      color: AppTokens.muted,
                    ),
                  ),
                  Semantics(
                    container: true,
                    toggled: _nearbyOn,
                    label: l10n.sync_nearby_switch,
                    excludeSemantics: true,
                    onTap: () => _toggleNearby(!_nearbyOn),
                    child: InkWell(
                      onTap: () => _toggleNearby(!_nearbyOn),
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(minHeight: 56),
                        child: Row(
                          children: [
                            Expanded(
                              child: Text(
                                l10n.sync_nearby_switch,
                                style: const TextStyle(
                                  fontSize: 18,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                            IgnorePointer(
                              child: Switch(
                                value: _nearbyOn,
                                onChanged: (_) {},
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                  if (_nearbyError != null)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: Text(
                        _nearbyError!,
                        style: const TextStyle(
                          fontSize: 16,
                          color: AppTokens.dangerInk,
                        ),
                      ),
                    ),
                  if (_nearbyOn && devices.isEmpty)
                    Text(
                      l10n.sync_nearby_searching,
                      style: const TextStyle(
                        fontSize: 16,
                        color: AppTokens.muted,
                      ),
                    ),
                  for (final d in devices)
                    NearbyDeviceTile(
                      key: ValueKey('nearby-${d.id}'),
                      device: d,
                      onAnswer: (m) => repo.answerCode(d.id, m),
                      onSync: () => repo.syncWith(d.id),
                    ),
                  if (queued.isNotEmpty) ...[
                    const SizedBox(height: 16),
                    _Section(l10n.sync_ai_title),
                    for (final q in queued)
                      QueuedAiTile(
                        key: ValueKey('queued-${q.id}'),
                        item: q,
                        onDelete: () => repo.deleteQueued(q.id),
                        onView: () => context.push(Routes.add),
                      ),
                  ],
                  if (rejected.isNotEmpty) ...[
                    const SizedBox(height: 16),
                    _Section(l10n.sync_rejected_title),
                    for (final r in rejected)
                      _RejectedTile(
                        key: ValueKey('rejected-${r.id}'),
                        row: r,
                        onFix: () =>
                            context.push(Routes.txn.replaceFirst(':id', r.id)),
                        onDelete: () => repo.dismissRejected(r.id),
                      ),
                  ],
                  const SizedBox(height: 16),
                  _Section(l10n.sync_last_title),
                  Text(
                    _lastWords(l10n, last, style),
                    style: const TextStyle(fontSize: 18, color: AppTokens.ink),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  String _lastWords(
    AppLocalizations l10n,
    LastSyncResult? last,
    NumeralStyle style,
  ) {
    if (last == null) return l10n.sync_last_none;
    if (last.pushed == 0 && last.pulled == 0) return l10n.sync_last_zero;
    return l10n.sync_last_result(
      countText(style, last.pushed),
      countText(style, last.pulled),
    );
  }
}

class _Section extends StatelessWidget {
  const _Section(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 6),
        child: Semantics(
          header: true,
          child: Text(
            text,
            style: const TextStyle(
              fontSize: 20,
              fontWeight: FontWeight.w800,
              color: AppTokens.ink,
            ),
          ),
        ),
      );
}

class _StatusCard extends StatelessWidget {
  const _StatusCard({
    required this.headline,
    required this.ok,
    required this.reassure,
    required this.button,
  });

  final String headline;
  final bool ok;
  final String reassure;
  final Widget button;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: ok ? AppTokens.greenTint : AppTokens.amberTint,
          borderRadius: BorderRadius.circular(AppTokens.radiusCard),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Icon(
                  ok ? Icons.check_circle : Icons.cloud_off,
                  size: 28,
                  color: ok ? AppTokens.deepGreen : AppTokens.amberInk,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    headline,
                    style: TextStyle(
                      fontSize: 20,
                      fontWeight: FontWeight.w800,
                      color: ok ? AppTokens.deepGreen : AppTokens.amberInk,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              reassure,
              style: const TextStyle(fontSize: 16, color: AppTokens.ink),
            ),
            const SizedBox(height: 14),
            button,
          ],
        ),
      );
}

class _RejectedTile extends StatelessWidget {
  const _RejectedTile({
    super.key,
    required this.row,
    required this.onFix,
    required this.onDelete,
  });

  final RejectedRow row;
  final VoidCallback onFix;
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final why = switch (row.reason) {
      'duplicate_trx_id' => l10n.sync_rejected_duplicate_trx_id,
      'forbidden' => l10n.sync_rejected_forbidden,
      'unknown_reference' => l10n.sync_rejected_unknown_reference,
      _ => l10n.sync_rejected_other,
    };
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppTokens.dangerTint,
        borderRadius: BorderRadius.circular(20),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.error, color: AppTokens.dangerInk),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  why,
                  style: const TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w600,
                    color: AppTokens.dangerInk,
                  ),
                ),
              ),
            ],
          ),
          Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              TextButton(
                onPressed: onFix,
                style: TextButton.styleFrom(
                  minimumSize: const Size(AppTokens.touchMin, 56),
                  foregroundColor: AppTokens.green,
                ),
                child: Text(
                  l10n.sync_rejected_fix,
                  style: const TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              TextButton(
                onPressed: onDelete,
                style: TextButton.styleFrom(
                  minimumSize: const Size(AppTokens.touchMin, 56),
                  foregroundColor: AppTokens.danger,
                ),
                child: Text(
                  l10n.sync_rejected_delete,
                  style: const TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
