import 'package:flutter/material.dart';

import '../../../core/money/money_format.dart';
import '../../../core/theme/tokens.dart';
import '../data/report_repository.dart';

const _shortBn = {
  '01': 'জানু',
  '02': 'ফেব্রু',
  '03': 'মার্চ',
  '04': 'এপ্রিল',
  '05': 'মে',
  '06': 'জুন',
  '07': 'জুলাই',
  '08': 'আগস্ট',
  '09': 'সেপ্টে',
  '10': 'অক্টো',
  '11': 'নভে',
  '12': 'ডিসে',
};

/// Short month name: "নভে".
String shortMonth(String month) => _shortBn[month.split('-')[1]]!;

/// A short amount for under a bar: "৳ ১৬.৮ হা" for thousands, "৳ ৫০০" below that.
String compactAmount(int paisa) {
  if (paisa >= 10000000) return '৳ ${_tenths(paisa ~/ 1000000)} লা';
  if (paisa >= 100000) return '৳ ${_tenths(paisa ~/ 10000)} হা';
  return '৳ ${toBanglaDigits(((paisa + 50) ~/ 100).toString())}';
}

/// [tenths] / 10 with at most one decimal, in Bangla digits (integer math only).
String _tenths(int tenths) {
  final whole = tenths ~/ 10;
  final frac = tenths % 10;
  return toBanglaDigits(frac == 0 ? '$whole' : '$whole.$frac');
}

/// Vertical bars with the month name and amount under each. Zero months draw no bar but keep
/// their label (AC-38). The latest month is drawn in dark green.
class TrendBars extends StatelessWidget {
  const TrendBars({super.key, required this.points});

  final List<TrendPoint> points;

  static const double barArea = 104;

  @override
  Widget build(BuildContext context) {
    final max =
        points.fold<int>(0, (a, p) => p.totalPaisa > a ? p.totalPaisa : a);
    final wide = points.length > 6;

    Widget col(TrendPoint p, bool last) {
      final h = max == 0 ? 0.0 : barArea * p.totalPaisa / max;
      final column = Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          SizedBox(
            height: barArea,
            child: Align(
              alignment: Alignment.bottomCenter,
              child: Container(
                height: h,
                decoration: BoxDecoration(
                  color: last ? AppTokens.green : const Color(0xFF7DB383),
                  borderRadius:
                      const BorderRadius.vertical(top: Radius.circular(6)),
                ),
              ),
            ),
          ),
          Container(height: 1, color: const Color(0xFFD9CDB5)),
          const SizedBox(height: 4),
          Text(
            shortMonth(p.month),
            maxLines: 1,
            style: TextStyle(
              fontSize: 12,
              fontWeight: last ? FontWeight.w700 : FontWeight.w400,
              color: last ? AppTokens.deepGreen : AppTokens.muted,
            ),
          ),
          Text(
            compactAmount(p.totalPaisa),
            maxLines: 1,
            style: const TextStyle(fontSize: 11, color: AppTokens.muted),
          ),
        ],
      );
      return wide
          ? SizedBox(width: 52, child: column)
          : Expanded(child: column);
    }

    final row = Row(
      crossAxisAlignment: CrossAxisAlignment.end,
      children: [
        for (var i = 0; i < points.length; i++) ...[
          if (i > 0) const SizedBox(width: 8),
          col(points[i], i == points.length - 1),
        ],
      ],
    );
    return wide
        ? SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            reverse: true,
            child: row,
          )
        : row;
  }
}
