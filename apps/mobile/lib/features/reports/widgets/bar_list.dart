import 'package:flutter/material.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money.dart';
import '../../../core/money/money_format.dart';
import '../../../core/theme/tokens.dart';
import '../../../l10n/gen/app_localizations.dart';
import '../data/report_repository.dart';

/// "প্রায় অর্ধেক": a share of the total in plain words, so the percentage is never alone.
String shareInWords(AppLocalizations l10n, int paisa, int totalPaisa) {
  if (totalPaisa <= 0) return l10n.rep_shareTiny;
  final p = paisa * 100 / totalPaisa;
  if (p < 5) return l10n.rep_shareTiny;
  if (p < 15) return l10n.rep_shareTenth;
  if (p < 23) return l10n.rep_shareFifth;
  if (p < 29) return l10n.rep_shareQuarter;
  if (p < 42) return l10n.rep_shareThird;
  if (p < 58) return l10n.rep_shareHalf;
  if (p < 70) return l10n.rep_shareTwoThirds;
  if (p < 85) return l10n.rep_shareThreeQuarters;
  return l10n.rep_shareAlmostAll;
}

/// Horizontal bars drawn with plain containers (no chart library). The longest bar is full width.
/// Each row: name, bar, amount, and below it the share in words and in percent.
class BarList extends StatelessWidget {
  const BarList({super.key, required this.rows, required this.totalPaisa});

  final List<ReportRow> rows;
  final int totalPaisa;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final max = rows.isEmpty ? 0 : rows.first.paisa;
    return Column(
      children: [
        for (final r in rows)
          Padding(
            padding: const EdgeInsets.only(bottom: 9),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    SizedBox(
                      width: 88,
                      child: Text(
                        r.name.isEmpty ? l10n.rep_unnamed : r.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: LayoutBuilder(
                        builder: (context, c) => Stack(
                          children: [
                            Container(
                              height: 16,
                              decoration: BoxDecoration(
                                color: const Color(0xFFEADFC9),
                                borderRadius: BorderRadius.circular(8),
                              ),
                            ),
                            Container(
                              height: 16,
                              width: max == 0
                                  ? 0
                                  : c.maxWidth *
                                      (r.paisa / max).clamp(0.0, 1.0),
                              decoration: BoxDecoration(
                                color: AppTokens.green,
                                borderRadius: BorderRadius.circular(8),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    SizedBox(
                      width: 72,
                      child: Text(
                        formatMoney(Money(r.paisa), style: NumeralStyle.bangla),
                        textAlign: TextAlign.end,
                        style: const TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                  ],
                ),
                Padding(
                  padding: const EdgeInsets.only(left: 96),
                  child: Text(
                    '${shareInWords(l10n, r.paisa, totalPaisa)} · '
                    '${toBanglaDigits('${totalPaisa <= 0 ? 0 : (r.paisa * 100 / totalPaisa).round()}')}%',
                    style: const TextStyle(
                      fontSize: 13,
                      color: AppTokens.muted,
                    ),
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }
}
