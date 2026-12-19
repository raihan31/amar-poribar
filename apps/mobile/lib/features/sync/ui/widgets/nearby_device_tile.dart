import 'package:flutter/material.dart';

import '../../../../core/l10n/l10n_x.dart';
import '../../../../core/theme/tokens.dart';
import '../../../../data/sync/peer_sync_engine.dart';
import '../../../../ui/status_chip.dart';

/// One nearby phone: status words, and while the codes are being compared a big হ্যাঁ/না (FR-SYNC-04).
class NearbyDeviceTile extends StatelessWidget {
  const NearbyDeviceTile({
    super.key,
    required this.device,
    required this.onAnswer,
    required this.onSync,
  });

  final NearbyDevice device;
  final void Function(bool matches) onAnswer;
  final VoidCallback onSync;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final (words, kind) = switch (device.status) {
      NearbyStatus.searching => (
          l10n.sync_nearby_searching,
          StatusKind.neutral
        ),
      NearbyStatus.asking => (l10n.sync_nearby_searching, StatusKind.warn),
      NearbyStatus.connected => (l10n.sync_nearby_connected, StatusKind.ok),
      NearbyStatus.synced => (l10n.sync_nearby_synced, StatusKind.ok),
    };
    final asking = device.status == NearbyStatus.asking;
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppTokens.white,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: AppTokens.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  device.name,
                  style: const TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                    color: AppTokens.ink,
                  ),
                ),
              ),
              StatusChip(kind: kind, label: words),
            ],
          ),
          if (asking) ...[
            const SizedBox(height: 10),
            Text(
              l10n.sync_nearby_codeQ(device.authCode),
              style: const TextStyle(
                fontSize: 22,
                fontWeight: FontWeight.w800,
                color: AppTokens.ink,
              ),
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: _Answer(
                    label: l10n.common_yes,
                    filled: true,
                    onTap: () => onAnswer(true),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: _Answer(
                    label: l10n.common_no,
                    filled: false,
                    onTap: () => onAnswer(false),
                  ),
                ),
              ],
            ),
          ] else if (device.status != NearbyStatus.searching) ...[
            const SizedBox(height: 8),
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: TextButton(
                onPressed: onSync,
                style: TextButton.styleFrom(
                  minimumSize: const Size(AppTokens.touchMin, 56),
                  foregroundColor: AppTokens.green,
                ),
                child: Text(
                  l10n.sync_nearby_syncBtn,
                  style: const TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _Answer extends StatelessWidget {
  const _Answer({
    required this.label,
    required this.filled,
    required this.onTap,
  });
  final String label;
  final bool filled;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final style = filled
        ? FilledButton.styleFrom(
            minimumSize: const Size(64, 56),
            backgroundColor: AppTokens.green,
          )
        : OutlinedButton.styleFrom(
            minimumSize: const Size(64, 56),
            foregroundColor: AppTokens.danger,
          );
    final text = Text(
      label,
      style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
    );
    return filled
        ? FilledButton(onPressed: onTap, style: style, child: text)
        : OutlinedButton(onPressed: onTap, style: style, child: text);
  }
}
