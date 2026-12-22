import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money.dart';
import '../../../core/money/money_format.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/theme/tokens.dart';
import '../../../ui/big_button.dart';
import '../../accounts/state/account_providers.dart';
import '../../home/state/home_providers.dart';
import '../../transactions/widgets/amount_keypad.dart';
import '../data/recurring_repository.dart';

/// "নতুন নিয়মিত খরচ" ([existing] null) or the change form of one. Pops with a [RecurringInput].
Future<RecurringInput?> showRecurringEditSheet(
  BuildContext context, {
  RecurringTemplate? existing,
}) =>
    showModalBottomSheet<RecurringInput>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => RecurringEditSheet(existing: existing),
    );

class RecurringEditSheet extends ConsumerStatefulWidget {
  const RecurringEditSheet({super.key, this.existing});

  final RecurringTemplate? existing;

  @override
  ConsumerState<RecurringEditSheet> createState() => _RecurringEditSheetState();
}

class _RecurringEditSheetState extends ConsumerState<RecurringEditSheet> {
  late final _name = TextEditingController(text: widget.existing?.name ?? '');
  late String _digits = widget.existing == null
      ? ''
      : '${widget.existing!.amountPaisa ~/ 100}'.replaceFirst(
          RegExp('^0+'),
          '',
        );
  late int _day = widget.existing?.dayOfMonth ?? 1;
  late int _remind = widget.existing?.remindDaysBefore ?? 2;
  late String? _categoryId = widget.existing?.categoryId;
  late String? _accountId = widget.existing?.accountId;
  late bool _active = widget.existing?.active ?? true;
  String? _error;

  static const _maxDigits = 9;
  static const _remindChoices = [0, 1, 2, 3, 7];

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  void _type(String d) {
    final next = (_digits + d).replaceFirst(RegExp('^0+'), '');
    if (next.length > _maxDigits) return;
    setState(() {
      _digits = next;
      _error = null;
    });
  }

  void _back() {
    if (_digits.isEmpty) return;
    setState(() => _digits = _digits.substring(0, _digits.length - 1));
  }

  void _save() {
    final l10n = context.l10n;
    final name = _name.text.trim();
    if (name.isEmpty) {
      setState(() => _error = l10n.rec_nameRequired);
      return;
    }
    if (_digits.isEmpty) {
      setState(() => _error = l10n.rec_amountRequired);
      return;
    }
    Navigator.pop(
      context,
      RecurringInput(
        name: name,
        amountPaisa: Money.fromTaka(int.parse(_digits)).paisa,
        dayOfMonth: _day,
        categoryId: _categoryId,
        accountId: _accountId,
        remindDaysBefore: _remind,
        active: _active,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final style = ref.watch(numeralStyleProvider);
    final scheme = Theme.of(context).colorScheme;
    final names = ref.watch(categoryNamesProvider).valueOrNull ?? const {};
    final accounts = ref.watch(accountsProvider).valueOrNull ?? const [];
    final taka = _digits.isEmpty ? 0 : int.parse(_digits);

    String n(int v) =>
        style == NumeralStyle.bangla ? toBanglaDigits('$v') : '$v';

    Widget chip(String label, bool selected, VoidCallback onTap, Key key) =>
        ChoiceChip(
          key: key,
          label: Text(label, style: const TextStyle(fontSize: 16)),
          selected: selected,
          onSelected: (_) => onTap(),
          materialTapTargetSize: MaterialTapTargetSize.padded,
          visualDensity: VisualDensity.comfortable,
          selectedColor: AppTokens.greenTint,
        );

    Widget label(String t) => Padding(
          padding: const EdgeInsets.only(top: 12, bottom: 4),
          child: Text(
            t,
            style: TextStyle(fontSize: 15, color: scheme.onSurfaceVariant),
          ),
        );

    Widget stepper(IconData icon, String key, VoidCallback onTap) => SizedBox(
          width: 56,
          height: 56,
          child: IconButton.filledTonal(
            key: ValueKey(key),
            onPressed: onTap,
            icon: Icon(icon, size: 28),
          ),
        );

    return Padding(
      padding: EdgeInsets.fromLTRB(
        20,
        16,
        20,
        16 + MediaQuery.of(context).viewInsets.bottom,
      ),
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.of(context).size.height * 0.9,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Flexible(
              child: SingleChildScrollView(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      widget.existing == null
                          ? l10n.rec_newTitle
                          : l10n.rec_editTitle,
                      style: const TextStyle(
                        fontSize: 22,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 8),
                    TextField(
                      key: const ValueKey('rec-name'),
                      controller: _name,
                      style: const TextStyle(fontSize: 18),
                      decoration: InputDecoration(labelText: l10n.rec_name),
                      onChanged: (_) => setState(() => _error = null),
                    ),
                    const SizedBox(height: 12),
                    Center(
                      child: Text(
                        formatMoney(Money.fromTaka(taka), style: style),
                        key: const ValueKey('rec-amount'),
                        style: const TextStyle(
                          fontSize: 36,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                    const SizedBox(height: 8),
                    AmountKeypad(
                      style: style,
                      onDigits: _type,
                      onBackspace: _back,
                    ),
                    label(l10n.rec_day),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        stepper(
                          Icons.remove,
                          'rec-day-minus',
                          () =>
                              setState(() => _day = _day <= 1 ? 31 : _day - 1),
                        ),
                        Text(
                          l10n.rec_dayValue(n(_day)),
                          key: const ValueKey('rec-day'),
                          style: const TextStyle(
                            fontSize: 22,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        stepper(
                          Icons.add,
                          'rec-day-plus',
                          () =>
                              setState(() => _day = _day >= 31 ? 1 : _day + 1),
                        ),
                      ],
                    ),
                    label(l10n.rec_remindPick),
                    Wrap(
                      spacing: 8,
                      runSpacing: 4,
                      children: [
                        for (final d in _remindChoices)
                          chip(
                            d == 0
                                ? l10n.rec_remindSameDay
                                : l10n.rec_remind(n(d)),
                            _remind == d,
                            () => setState(() => _remind = d),
                            ValueKey('rec-remind-$d'),
                          ),
                      ],
                    ),
                    if (names.isNotEmpty) ...[
                      label(l10n.rec_category),
                      Wrap(
                        spacing: 8,
                        runSpacing: 4,
                        children: [
                          chip(
                            l10n.rec_none,
                            _categoryId == null,
                            () => setState(() => _categoryId = null),
                            const ValueKey('rec-cat-none'),
                          ),
                          for (final e in names.entries)
                            chip(
                              e.value,
                              _categoryId == e.key,
                              () => setState(() => _categoryId = e.key),
                              ValueKey('rec-cat-${e.key}'),
                            ),
                        ],
                      ),
                    ],
                    if (accounts.isNotEmpty) ...[
                      label(l10n.rec_account),
                      Wrap(
                        spacing: 8,
                        runSpacing: 4,
                        children: [
                          chip(
                            l10n.rec_none,
                            _accountId == null,
                            () => setState(() => _accountId = null),
                            const ValueKey('rec-acct-none'),
                          ),
                          for (final a in accounts)
                            chip(
                              a.name,
                              _accountId == a.id,
                              () => setState(() => _accountId = a.id),
                              ValueKey('rec-acct-${a.id}'),
                            ),
                        ],
                      ),
                    ],
                    if (widget.existing != null)
                      SwitchListTile(
                        key: const ValueKey('rec-active'),
                        contentPadding: EdgeInsets.zero,
                        title: Text(
                          l10n.rec_active,
                          style: const TextStyle(fontSize: 18),
                        ),
                        value: _active,
                        onChanged: (v) => setState(() => _active = v),
                      ),
                  ],
                ),
              ),
            ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Text(
                  _error!,
                  style: const TextStyle(
                    fontSize: 16,
                    color: AppTokens.danger,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            const SizedBox(height: 12),
            BigButton(label: l10n.rec_save, onPressed: _save),
          ],
        ),
      ),
    );
  }
}
