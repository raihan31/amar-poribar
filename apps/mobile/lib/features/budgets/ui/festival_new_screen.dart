import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money.dart';
import '../../../core/money/money_format.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/theme/tokens.dart';
import '../../../ui/big_button.dart';
import '../../home/state/home_providers.dart';
import '../../transactions/widgets/amount_keypad.dart';
import '../data/festival_repository.dart';
import '../state/budget_providers.dart';

/// Step of the split buttons: ৳ 500 (no sliders, big buttons).
const festivalStepPaisa = 50000;

/// Shares of the suggested split, in percent: animal, market, clothes; charity takes the rest.
const _shares = [50, 25, 16];

/// Suggested split of [totalPaisa] into four parts (animal, market, clothes, charity) that always
/// add up to the total: the first three are rounded down to ৳ 1, charity takes what is left.
List<int> suggestSplit(int totalPaisa) {
  final parts = <int>[];
  var used = 0;
  for (final s in _shares) {
    final p = (totalPaisa * s ~/ 100) ~/ 100 * 100;
    parts.add(p);
    used += p;
  }
  parts.add(totalPaisa - used);
  return parts;
}

/// Picks a day. Tests override it; the app uses the Material date picker.
typedef FestivalDatePicker = Future<DateTime?> Function(
  BuildContext context,
  DateTime initial,
  DateTime first,
  DateTime last,
);

final festivalDatePickerProvider = Provider<FestivalDatePicker>(
  (ref) => (context, initial, first, last) => showDatePicker(
        context: context,
        initialDate: initial,
        firstDate: first,
        lastDate: last,
      ),
);

const _months = [
  'জানুয়ারি',
  'ফেব্রুয়ারি',
  'মার্চ',
  'এপ্রিল',
  'মে',
  'জুন',
  'জুলাই',
  'আগস্ট',
  'সেপ্টেম্বর',
  'অক্টোবর',
  'নভেম্বর',
  'ডিসেম্বর',
];

String _ymd(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// E4: a one-off festival budget with a suggested split. Board: FestivalNew.dc.html.
/// Route `/festival/new`.
class FestivalNewScreen extends ConsumerStatefulWidget {
  const FestivalNewScreen({super.key});

  @override
  ConsumerState<FestivalNewScreen> createState() => _FestivalNewScreenState();
}

class _FestivalNewScreenState extends ConsumerState<FestivalNewScreen> {
  late final TextEditingController _name;
  late DateTime _start;
  late DateTime _end;
  int _totalPaisa = 5000000; // ৳ 50,000
  late List<int> _split;
  bool _saving = false;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    final today = dhakaNow(ref.read(homeClockProvider));
    _start = DateTime.utc(today.year, today.month, today.day);
    _end = _start.add(const Duration(days: 5));
    _split = suggestSplit(_totalPaisa);
    // The name is filled in `didChangeDependencies` (needs the localisation).
    _name = TextEditingController();
  }

  bool _nameSet = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_nameSet) {
      _nameSet = true;
      _name.text = context.l10n.fest_defaultName;
    }
  }

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  int get _rest => _totalPaisa - _split.fold(0, (a, b) => a + b);
  bool get _endBeforeStart => _end.isBefore(_start);

  String _day(DateTime d, NumeralStyle style) {
    final n =
        style == NumeralStyle.bangla ? toBanglaDigits('${d.day}') : '${d.day}';
    return '$n ${_months[d.month - 1]}';
  }

  Future<void> _pick({required bool isStart}) async {
    final picker = ref.read(festivalDatePickerProvider);
    final now = dhakaNow(ref.read(homeClockProvider));
    final first = DateTime.utc(now.year - 1);
    final last = DateTime.utc(now.year + 5, 12, 31);
    final picked = await picker(context, isStart ? _start : _end, first, last);
    if (picked == null || !mounted) return;
    final d = DateTime.utc(picked.year, picked.month, picked.day);
    setState(() => isStart ? _start = d : _end = d);
  }

  Future<void> _editAmount() async {
    final style = ref.read(numeralStyleProvider);
    final taka = await showModalBottomSheet<int>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) =>
          _AmountSheet(initialTaka: _totalPaisa ~/ 100, style: style),
    );
    if (taka == null || !mounted) return;
    setState(() {
      _totalPaisa = taka * 100;
      _split = suggestSplit(_totalPaisa); // a new total starts a new suggestion
    });
  }

  void _step(int i, int deltaPaisa) {
    final next = _split[i] + deltaPaisa;
    if (next < 0) return;
    setState(() => _split = [..._split]..[i] = next);
  }

  bool get _canSave =>
      !_saving &&
      _totalPaisa > 0 &&
      _name.text.trim().isNotEmpty &&
      !_endBeforeStart &&
      _rest == 0;

  Future<void> _save() async {
    setState(() {
      _saving = true;
      _failed = false;
    });
    try {
      await ref.read(festivalRepositoryProvider).create(
            FestivalInput(
              name: _name.text.trim(),
              startsOn: _ymd(_start),
              endsOn: _ymd(_end),
              limitPaisa: _totalPaisa,
            ),
          );
      ref.invalidate(festivalBudgetsProvider); // the card shows on B3
      if (mounted && context.canPop()) context.pop();
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final style = ref.watch(numeralStyleProvider);
    final scheme = Theme.of(context).colorScheme;
    final names = [
      l10n.fest_catAnimal,
      l10n.fest_catMarket,
      l10n.fest_catClothes,
      l10n.fest_catCharity,
    ];
    String money(int paisa) => formatMoney(Money(paisa), style: style);
    final rest = _rest;

    Widget field({
      required Widget child,
      VoidCallback? onTap,
      Key? key,
      double height = 56,
    }) =>
        Semantics(
          button: onTap != null,
          child: InkWell(
            key: key,
            onTap: onTap,
            borderRadius: BorderRadius.circular(16),
            child: Container(
              height: height,
              padding: const EdgeInsets.symmetric(horizontal: 14),
              alignment: Alignment.centerLeft,
              decoration: BoxDecoration(
                color: scheme.surface,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: AppTokens.inputBorder, width: 2),
              ),
              child: child,
            ),
          ),
        );

    Widget label(String t) => Padding(
          padding: const EdgeInsets.fromLTRB(20, 12, 20, 6),
          child: Text(
            t,
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
          ),
        );

    final Widget status;
    if (_failed) {
      status = _StatusLine(
        key: const ValueKey('fest-status'),
        icon: Icons.error_outline,
        text: l10n.fest_saveFailed,
        color: AppTokens.danger,
      );
    } else if (_endBeforeStart) {
      status = _StatusLine(
        key: const ValueKey('fest-status'),
        icon: Icons.error_outline,
        text: l10n.fest_endBeforeStart,
        color: AppTokens.danger,
      );
    } else if (rest == 0) {
      status = _StatusLine(
        key: const ValueKey('fest-status'),
        icon: Icons.check,
        text: l10n.fest_matched(money(0)),
        color: AppTokens.deepGreen,
      );
    } else if (rest > 0) {
      status = _StatusLine(
        key: const ValueKey('fest-status'),
        icon: Icons.info_outline,
        text: l10n.fest_remaining(money(rest)),
        color: AppTokens.amberInk,
      );
    } else {
      status = _StatusLine(
        key: const ValueKey('fest-status'),
        icon: Icons.error_outline,
        text: l10n.fest_over(money(-rest)),
        color: AppTokens.danger,
      );
    }

    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: ListView(
                padding: const EdgeInsets.only(bottom: 8),
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
                    child: Row(
                      children: [
                        IconButton(
                          tooltip: l10n.fest_back,
                          constraints: const BoxConstraints.tightFor(
                            width: 56,
                            height: 56,
                          ),
                          icon: const Icon(Icons.chevron_left, size: 32),
                          onPressed: () =>
                              context.canPop() ? context.pop() : null,
                        ),
                        Expanded(
                          child: Text(
                            l10n.fest_title,
                            style: const TextStyle(
                              fontSize: 26,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  label(l10n.fest_which),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 20),
                    child: TextField(
                      key: const ValueKey('fest-name'),
                      controller: _name,
                      maxLength: 80,
                      onChanged: (_) => setState(() {}),
                      style: const TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.w600,
                      ),
                      decoration: InputDecoration(
                        counterText: '',
                        errorText: _name.text.trim().isEmpty
                            ? l10n.fest_nameRequired
                            : null,
                        contentPadding: const EdgeInsets.symmetric(
                          horizontal: 14,
                          vertical: 16,
                        ),
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(16),
                          borderSide: const BorderSide(
                            color: AppTokens.green,
                            width: 3,
                          ),
                        ),
                        enabledBorder: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(16),
                          borderSide: const BorderSide(
                            color: AppTokens.green,
                            width: 3,
                          ),
                        ),
                      ),
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(20, 12, 20, 0),
                    child: Row(
                      children: [
                        Expanded(
                          child: _DateBox(
                            caption: l10n.fest_start,
                            child: field(
                              key: const ValueKey('fest-start'),
                              onTap: () => unawaited(_pick(isStart: true)),
                              child: Text(
                                _day(_start, style),
                                style: const TextStyle(
                                  fontSize: 18,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: _DateBox(
                            caption: l10n.fest_end,
                            child: field(
                              key: const ValueKey('fest-end'),
                              onTap: () => unawaited(_pick(isStart: false)),
                              child: Text(
                                _day(_end, style),
                                style: const TextStyle(
                                  fontSize: 18,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  label(l10n.fest_total),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 20),
                    child: field(
                      key: const ValueKey('fest-amount'),
                      height: 64,
                      onTap: () => unawaited(_editAmount()),
                      child: Text(
                        money(_totalPaisa),
                        style: const TextStyle(
                          fontSize: 30,
                          fontWeight: FontWeight.w700,
                          color: AppTokens.green,
                        ),
                      ),
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(20, 14, 20, 0),
                    child: Text.rich(
                      TextSpan(
                        text: l10n.fest_where,
                        style: const TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w600,
                        ),
                        children: [
                          TextSpan(
                            text: ' ${l10n.fest_whereHint}',
                            style: TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w500,
                              color: scheme.onSurfaceVariant,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  for (var i = 0; i < names.length; i++)
                    _SplitRow(
                      key: ValueKey('fest-split-$i'),
                      name: names[i],
                      amount: money(_split[i]),
                      fraction: _totalPaisa <= 0
                          ? 0
                          : (_split[i] / _totalPaisa).clamp(0, 1),
                      moreLabel: l10n.fest_more(names[i]),
                      lessLabel: l10n.fest_less(names[i]),
                      onMore: () => _step(i, festivalStepPaisa),
                      onLess: _split[i] >= festivalStepPaisa
                          ? () => _step(i, -festivalStepPaisa)
                          : null,
                    ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(20, 10, 20, 0),
                    child: status,
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
              child: BigButton(
                label: l10n.fest_save,
                icon: Icons.check,
                height: 68,
                onPressed: _canSave ? () => unawaited(_save()) : null,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _DateBox extends StatelessWidget {
  const _DateBox({required this.caption, required this.child});
  final String caption;
  final Widget child;

  @override
  Widget build(BuildContext context) => Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            caption,
            style: TextStyle(
              fontSize: 14,
              color: Theme.of(context).colorScheme.onSurfaceVariant,
            ),
          ),
          const SizedBox(height: 2),
          child,
        ],
      );
}

class _StatusLine extends StatelessWidget {
  const _StatusLine({
    super.key,
    required this.icon,
    required this.text,
    required this.color,
  });
  final IconData icon;
  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) => Row(
        children: [
          Icon(icon, color: color, size: 22),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              text,
              style: TextStyle(
                fontSize: 15,
                fontWeight: FontWeight.w700,
                color: color,
              ),
            ),
          ),
        ],
      );
}

class _SplitRow extends StatelessWidget {
  const _SplitRow({
    super.key,
    required this.name,
    required this.amount,
    required this.fraction,
    required this.moreLabel,
    required this.lessLabel,
    required this.onMore,
    required this.onLess,
  });

  final String name;
  final String amount;
  final double fraction;
  final String moreLabel;
  final String lessLabel;
  final VoidCallback onMore;
  final VoidCallback? onLess;

  @override
  Widget build(BuildContext context) {
    Widget btn(String label, IconData icon, VoidCallback? onTap, Key key) =>
        Semantics(
          button: true,
          label: label,
          excludeSemantics: true,
          child: SizedBox(
            width: 48,
            height: 48,
            child: Material(
              color: Theme.of(context).colorScheme.surface,
              shape: CircleBorder(
                side: BorderSide(
                  color:
                      onTap == null ? AppTokens.border : AppTokens.inputBorder,
                  width: 2,
                ),
              ),
              child: InkWell(
                key: key,
                customBorder: const CircleBorder(),
                onTap: onTap,
                child: Icon(
                  icon,
                  size: 24,
                  color: onTap == null ? AppTokens.switchOff : null,
                ),
              ),
            ),
          ),
        );

    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 8, 20, 0),
      child: Column(
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                name,
                style: const TextStyle(
                  fontSize: 17,
                  fontWeight: FontWeight.w700,
                ),
              ),
              Text(
                amount,
                key: ValueKey('${(key as ValueKey).value}-amount'),
                style: const TextStyle(
                  fontSize: 17,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ),
          Row(
            children: [
              btn(
                lessLabel,
                Icons.remove,
                onLess,
                ValueKey('${(key as ValueKey).value}-less'),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(7),
                  child: LinearProgressIndicator(
                    value: fraction.toDouble(),
                    minHeight: 14,
                    backgroundColor: const Color(0xFFEADFC9),
                    color: AppTokens.green,
                  ),
                ),
              ),
              const SizedBox(width: 10),
              btn(
                moreLabel,
                Icons.add,
                onMore,
                ValueKey('${(key as ValueKey).value}-more'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// The amount on the big keypad. Pops with whole taka.
class _AmountSheet extends StatefulWidget {
  const _AmountSheet({required this.initialTaka, required this.style});
  final int initialTaka;
  final NumeralStyle style;

  @override
  State<_AmountSheet> createState() => _AmountSheetState();
}

class _AmountSheetState extends State<_AmountSheet> {
  static const _maxDigits = 9;
  late String _digits = widget.initialTaka > 0 ? '${widget.initialTaka}' : '';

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
    final taka = _digits.isEmpty ? 0 : int.parse(_digits);
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Center(
            child: Text(
              formatMoney(Money.fromTaka(taka), style: widget.style),
              key: const ValueKey('fest-keypad-amount'),
              style: const TextStyle(fontSize: 36, fontWeight: FontWeight.w700),
            ),
          ),
          const SizedBox(height: 12),
          AmountKeypad(
            style: widget.style,
            onDigits: _type,
            onBackspace: _back,
          ),
          const SizedBox(height: 12),
          BigButton(
            label: context.l10n.fest_amountDone,
            onPressed: taka <= 0 ? null : () => Navigator.pop(context, taka),
          ),
        ],
      ),
    );
  }
}
