import 'package:flutter/material.dart';

import '../../../../core/l10n/l10n_x.dart';
import '../../../../core/theme/tokens.dart';
import '../../../../ui/status_chip.dart';
import '../../data/sync_status_repository.dart';

/// A text waiting for the AI: "কথা থেকে খসড়া: ইন্টারনেট এলে বুঝে নেব" (FR-SYNC-03).
class QueuedAiTile extends StatelessWidget {
  const QueuedAiTile({
    super.key,
    required this.item,
    required this.onDelete,
    required this.onView,
  });

  final QueuedAiItem item;
  final VoidCallback onDelete;
  final VoidCallback onView;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final headline = switch (item.status) {
      QueuedAiStatus.queued => l10n.sync_ai_queued,
      QueuedAiStatus.ready => l10n.sync_ai_ready,
      QueuedAiStatus.failed => l10n.sync_ai_failed,
    };
    final chip = switch (item.status) {
      QueuedAiStatus.queued => StatusChip(
          kind: StatusKind.warn,
          label: l10n.sync_ai_waiting,
        ),
      QueuedAiStatus.ready => StatusChip(
          kind: StatusKind.ok,
          label: l10n.sync_ai_view,
        ),
      QueuedAiStatus.failed => StatusChip(
          kind: StatusKind.bad,
          label: l10n.sync_ai_failed,
        ),
    };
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
          Text(
            headline,
            style: const TextStyle(
              fontSize: 18,
              fontWeight: FontWeight.w700,
              color: AppTokens.ink,
            ),
          ),
          if (item.text.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(
              item.text,
              style: const TextStyle(fontSize: 16, color: AppTokens.muted),
            ),
          ],
          const SizedBox(height: 8),
          Row(
            children: [
              chip,
              const Spacer(),
              if (item.status == QueuedAiStatus.ready)
                TextButton(
                  onPressed: onView,
                  style: TextButton.styleFrom(
                    minimumSize: const Size(AppTokens.touchMin, 56),
                    foregroundColor: AppTokens.green,
                  ),
                  child: Text(
                    l10n.sync_ai_view,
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
                  l10n.sync_ai_delete,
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
