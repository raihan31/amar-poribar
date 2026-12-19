import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money.dart';
import '../../../core/money/money_format.dart';
import '../../../core/theme/tokens.dart';
import '../../../domain/models/role.dart';
import '../../../ui/app_header.dart';
import '../../family/state/family_providers.dart';
import '../../home/state/home_providers.dart';
import '../../transactions/state/transactions_controller.dart'
    show csvSharerProvider;
import '../data/report_repository.dart';
import '../state/report_providers.dart';
import '../widgets/bar_list.dart';
import '../widgets/trend_bars.dart';

String _taka(int paisa) =>
    formatMoney(Money(paisa), style: NumeralStyle.bangla);

/// E5: where the money went by category, member and account, and the 6/12-month trend.
/// Board: Reports.dc.html. Route `/reports`.
class ReportsScreen extends ConsumerWidget {
  const ReportsScreen({super.key});

  static const double segmentHeight = 56;

  Future<void> _csv(BuildContext context, WidgetRef ref) async {
    final messenger = ScaffoldMessenger.of(context);
    final failed = context.l10n.rep_csvFailed;
    try {
      final month = ref.read(homeMonthProvider);
      final months = ref.read(reportTrendMonthsProvider);
      final csv =
          await ref.read(reportRepositoryProvider).exportCsv(month, months);
      await ref.read(csvSharerProvider)('amar-poribar-$month-$months.csv', csv);
    } catch (_) {
      messenger.showSnackBar(SnackBar(content: Text(failed)));
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final viewer = ref.watch(currentRoleProvider) == FamilyRole.viewer;
    final data = ref.watch(reportSummaryProvider).valueOrNull;
    final trend = ref.watch(reportTrendProvider).valueOrNull;
    final months = ref.watch(reportTrendMonthsProvider);
    final segment =
        viewer ? ReportSegment.category : ref.watch(reportSegmentProvider);

    final rows = switch (segment) {
      ReportSegment.category => data?.byCategory,
      ReportSegment.member => data?.byMember,
      ReportSegment.account => data?.byAccount,
    };

    return Scaffold(
      backgroundColor: AppTokens.bg,
      body: SafeArea(
        child: Column(
          children: [
            AppHeader(title: l10n.rep_title),
            Expanded(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(20, 4, 20, 12),
                children: [
                  if (data != null) ...[
                    Row(
                      children: [
                        _Stat(
                          l10n.rep_income,
                          data.incomePaisa,
                          AppTokens.deepGreen,
                        ),
                        const SizedBox(width: 10),
                        _Stat(
                          l10n.rep_expense,
                          data.expensePaisa,
                          AppTokens.danger,
                        ),
                        const SizedBox(width: 10),
                        _Stat(l10n.rep_left, data.leftPaisa, null),
                      ],
                    ),
                    const SizedBox(height: 8),
                    _Compare(data),
                  ],
                  const SizedBox(height: 10),
                  if (viewer)
                    Text(
                      l10n.rep_viewerNote,
                      style: const TextStyle(
                        fontSize: 15,
                        color: AppTokens.muted,
                      ),
                    )
                  else
                    Row(
                      children: [
                        for (final s in ReportSegment.values) ...[
                          if (s != ReportSegment.category)
                            const SizedBox(width: 6),
                          Expanded(
                            child: _Pill(
                              label: switch (s) {
                                ReportSegment.category => l10n.rep_segCategory,
                                ReportSegment.member => l10n.rep_segMember,
                                ReportSegment.account => l10n.rep_segAccount,
                              },
                              selected: s == segment,
                              height: segmentHeight,
                              onTap: () => ref
                                  .read(reportSegmentProvider.notifier)
                                  .state = s,
                            ),
                          ),
                        ],
                      ],
                    ),
                  const SizedBox(height: 12),
                  if (rows != null && rows.isNotEmpty)
                    BarList(rows: rows, totalPaisa: data!.expensePaisa)
                  else if (data != null)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 12),
                      child: Text(
                        l10n.rep_empty,
                        style: const TextStyle(
                          fontSize: 16,
                          color: AppTokens.muted,
                        ),
                      ),
                    ),
                  const SizedBox(height: 16),
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          l10n.rep_trendTitle,
                          style: const TextStyle(
                            fontSize: 17,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                      _Pill(
                        label: l10n.rep_months6,
                        selected: months == 6,
                        height: AppTokens.touchMin,
                        onTap: () => ref
                            .read(reportTrendMonthsProvider.notifier)
                            .state = 6,
                      ),
                      const SizedBox(width: 6),
                      _Pill(
                        label: l10n.rep_months12,
                        selected: months == 12,
                        height: AppTokens.touchMin,
                        onTap: () => ref
                            .read(reportTrendMonthsProvider.notifier)
                            .state = 12,
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  if (trend != null) TrendBars(points: trend),
                ],
              ),
            ),
            if (!viewer)
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
                child: SizedBox(
                  width: double.infinity,
                  height: 60,
                  child: OutlinedButton.icon(
                    onPressed: () => _csv(context, ref),
                    icon: const Icon(Icons.file_download_outlined, size: 26),
                    label: Text(l10n.rep_csv),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: AppTokens.green,
                      backgroundColor: AppTokens.white,
                      side: const BorderSide(color: AppTokens.green, width: 3),
                      shape: const StadiumBorder(),
                      textStyle: const TextStyle(
                        fontSize: 19,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat(this.label, this.paisa, this.color);

  final String label;
  final int paisa;
  final Color? color;

  @override
  Widget build(BuildContext context) => Expanded(
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: BoxDecoration(
            color: AppTokens.white,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: AppTokens.border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                label,
                style: const TextStyle(fontSize: 13, color: AppTokens.muted),
              ),
              FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  _taka(paisa),
                  style: TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.w700,
                    color: color,
                  ),
                ),
              ),
            ],
          ),
        ),
      );
}

class _Compare extends StatelessWidget {
  const _Compare(this.data);

  final ReportData data;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final diff = data.expensePaisa - data.previousExpensePaisa;
    if (data.previousExpensePaisa == 0 && data.expensePaisa == 0) {
      return const SizedBox.shrink();
    }
    final text = diff == 0
        ? l10n.rep_sameAsLast
        : diff > 0
            ? l10n.rep_moreThanLast(_taka(diff))
            : l10n.rep_lessThanLast(_taka(-diff));
    final color = diff > 0 ? AppTokens.danger : AppTokens.deepGreen;
    return Row(
      children: [
        Icon(
          diff > 0 ? Icons.arrow_upward : Icons.arrow_downward,
          size: 20,
          color: color,
        ),
        const SizedBox(width: 6),
        Expanded(
          child: Text(
            text,
            style: TextStyle(
              fontSize: 15,
              fontWeight: FontWeight.w600,
              color: color,
            ),
          ),
        ),
      ],
    );
  }
}

class _Pill extends StatelessWidget {
  const _Pill({
    required this.label,
    required this.selected,
    required this.height,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final double height;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Semantics(
        button: true,
        selected: selected,
        label: label,
        excludeSemantics: true,
        onTap: onTap,
        child: GestureDetector(
          onTap: onTap,
          behavior: HitTestBehavior.opaque,
          child: Container(
            height: height,
            padding: const EdgeInsets.symmetric(horizontal: 14),
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: selected ? AppTokens.greenTint : AppTokens.white,
              borderRadius: BorderRadius.circular(height / 2),
              border: Border.all(
                color: selected ? AppTokens.green : AppTokens.inputBorder,
                width: selected ? 3 : 2,
              ),
            ),
            child: Text(
              selected ? '✓ $label' : label,
              style: TextStyle(
                fontSize: 16,
                fontWeight: selected ? FontWeight.w700 : FontWeight.w600,
                color: selected ? AppTokens.green : AppTokens.ink,
              ),
            ),
          ),
        ),
      );
}
