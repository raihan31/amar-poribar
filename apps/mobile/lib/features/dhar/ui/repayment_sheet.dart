import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money.dart';
import '../../../core/money/money_format.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/theme/tokens.dart';
import '../../../ui/big_button.dart';
import '../../transactions/widgets/amount_keypad.dart';
import '../domain/dhar_status.dart';

/// Opens the part-payment sheet; resolves to the paisa typed, or null when dismissed.
Future<int?> showRepaymentSheet(BuildContext context, DharEntry entry) =>
    showModalBottomSheet<int>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => RepaymentSheet(entry: entry),
    );

/// Partial repayment with the big keypad (T-MOB-66 step 3). Whole taka only; more than what is
/// left is refused with words.
class RepaymentSheet extends ConsumerStatefulWidget {
  const RepaymentSheet({super.key, required this.entry});

  final DharEntry entry;

  @override
  ConsumerState<RepaymentSheet> createState() => _RepaymentSheetState();
}

class _RepaymentSheetState extends ConsumerState<RepaymentSheet> {
  String _digits = '';
  static const _maxDigits = 9;

  int get _paisa =>
      _digits.isEmpty ? 0 : Money.fromTaka(int.parse(_digits)).paisa;
  bool get _over => _paisa > widget.entry.remainingPaisa;

  void _type(String d) {
    final next = (_digits + d).replaceFirst(RegExp('^0+'), '');
    if (next.length > _maxDigits) return;
    setState(() => _digits = next);
  }

  void _back() {
    if (_digits.isEmpty) return;
    setState(() => _digits = _digits.substring(0, _digits.length - 1));
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final style = ref.watch(numeralStyleProvider);
    final lent = widget.entry.direction == DharDirection.lent;
    String taka(int p) => formatMoney(Money(p), style: style);
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 16),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              lent ? l10n.dhar_repayTitleLent : l10n.dhar_repayTitleBorrowed,
              style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 4),
            Text(
              '${widget.entry.personName} · ${l10n.dhar_left(taka(widget.entry.remainingPaisa))}',
              style: const TextStyle(fontSize: 16, color: AppTokens.muted),
            ),
            const SizedBox(height: 12),
            Text(
              taka(_paisa),
              key: const Key('dhar-repay-amount'),
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 40, fontWeight: FontWeight.w700),
            ),
            if (_over)
              Text(
                l10n.dhar_repayOver,
                key: const Key('dhar-repay-over'),
                textAlign: TextAlign.center,
                style:
                    const TextStyle(fontSize: 16, color: AppTokens.dangerInk),
              ),
            const SizedBox(height: 12),
            AmountKeypad(style: style, onDigits: _type, onBackspace: _back),
            const SizedBox(height: 12),
            BigButton(
              key: const Key('dhar-repay-save'),
              label: l10n.dhar_repaySave,
              onPressed: _paisa > 0 && !_over
                  ? () => Navigator.pop(context, _paisa)
                  : null,
            ),
          ],
        ),
      ),
    );
  }
}
