import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money.dart';
import '../../../core/money/money_format.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/theme/tokens.dart';
import '../../../ui/big_button.dart';
import '../../transactions/widgets/amount_keypad.dart';
import '../state/dhar_providers.dart';
import 'dhar_format.dart';

/// "নতুন ধার" ([existing] null) or change one entry. Resolves to the draft to save.
Future<DharDraft?> showDharEditSheet(
  BuildContext context, {
  required DharDirection direction,
  DharEntry? existing,
}) =>
    showModalBottomSheet<DharDraft>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => DharEditSheet(direction: direction, existing: existing),
    );

class DharEditSheet extends ConsumerStatefulWidget {
  const DharEditSheet({super.key, required this.direction, this.existing});

  final DharDirection direction;
  final DharEntry? existing;

  @override
  ConsumerState<DharEditSheet> createState() => _DharEditSheetState();
}

class _DharEditSheetState extends ConsumerState<DharEditSheet> {
  late final _name =
      TextEditingController(text: widget.existing?.personName ?? '');
  late final _phone =
      TextEditingController(text: widget.existing?.personPhone ?? '');
  late final _note = TextEditingController(text: widget.existing?.note ?? '');
  late String _digits = widget.existing == null
      ? ''
      : '${widget.existing!.amountPaisa ~/ 100}'
          .replaceFirst(RegExp('^0+'), '');
  late String? _due = widget.existing?.dueDate;
  late bool _private = widget.existing?.isPrivate ?? false;
  static const _maxDigits = 9;

  @override
  void dispose() {
    _name.dispose();
    _phone.dispose();
    _note.dispose();
    super.dispose();
  }

  bool get _valid => _name.text.trim().isNotEmpty && _digits.isNotEmpty;

  void _type(String d) {
    final next = (_digits + d).replaceFirst(RegExp('^0+'), '');
    if (next.length > _maxDigits) return;
    setState(() => _digits = next);
  }

  void _back() {
    if (_digits.isEmpty) return;
    setState(() => _digits = _digits.substring(0, _digits.length - 1));
  }

  void _dueIn(int days) {
    final t = ref.read(dharTodayProvider).add(Duration(days: days));
    setState(() => _due = dayKey(t));
  }

  Future<void> _pick() async {
    final today = ref.read(dharTodayProvider);
    final picked = await showDatePicker(
      context: context,
      initialDate: parseDay(_due) ?? today,
      firstDate: DateTime(today.year - 1),
      lastDate: DateTime(today.year + 10),
    );
    if (picked != null) setState(() => _due = dayKey(picked));
  }

  void _save() {
    final phone = _phone.text.trim();
    final note = _note.text.trim();
    Navigator.pop(
      context,
      DharDraft(
        direction: widget.direction,
        personName: _name.text.trim(),
        personPhone: phone.isEmpty ? null : phone,
        amountPaisa: Money.fromTaka(int.parse(_digits)).paisa,
        date: widget.existing?.date ?? dayKey(ref.read(dharTodayProvider)),
        dueDate: _due,
        note: note.isEmpty ? null : note,
        isPrivate: _private,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final style = ref.watch(numeralStyleProvider);
    final lent = widget.direction == DharDirection.lent;
    final taka = _digits.isEmpty ? 0 : int.parse(_digits);
    final today = ref.watch(dharTodayProvider);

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

    InputDecoration deco(String hint) => InputDecoration(
          hintText: hint,
          filled: true,
          fillColor: AppTokens.white,
          border: OutlineInputBorder(
            borderRadius: BorderRadius.circular(16),
            borderSide: const BorderSide(color: AppTokens.inputBorder),
          ),
        );

    final dueChips = <(String, int?)>[
      (l10n.dhar_due7, 7),
      (l10n.dhar_due15, 15),
      (l10n.dhar_due30, 30),
    ];
    String? chipOf(int days) => dayKey(today.add(Duration(days: days)));

    return Padding(
      padding: EdgeInsets.fromLTRB(
        20,
        16,
        20,
        16 + MediaQuery.of(context).viewInsets.bottom,
      ),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              widget.existing == null
                  ? l10n.dhar_sheetNew
                  : l10n.dhar_sheetEdit,
              style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 4),
            Text(
              lent ? l10n.dhar_whoLent : l10n.dhar_whoBorrowed,
              style: const TextStyle(fontSize: 16, color: AppTokens.muted),
            ),
            const SizedBox(height: 8),
            TextField(
              key: const Key('dhar-name'),
              controller: _name,
              style: const TextStyle(fontSize: 18),
              onChanged: (_) => setState(() {}),
              decoration: deco(l10n.dhar_namePerson),
            ),
            const SizedBox(height: 8),
            TextField(
              key: const Key('dhar-phone'),
              controller: _phone,
              keyboardType: TextInputType.phone,
              style: const TextStyle(fontSize: 18),
              decoration: deco(l10n.dhar_phone),
            ),
            const SizedBox(height: 12),
            Text(
              l10n.dhar_amount,
              style: const TextStyle(fontSize: 16, color: AppTokens.muted),
            ),
            Text(
              formatMoney(Money.fromTaka(taka), style: style),
              key: const Key('dhar-amount'),
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 36, fontWeight: FontWeight.w700),
            ),
            AmountKeypad(style: style, onDigits: _type, onBackspace: _back),
            const SizedBox(height: 12),
            Text(
              l10n.dhar_dueWhen,
              style: const TextStyle(fontSize: 16, color: AppTokens.muted),
            ),
            Wrap(
              spacing: 8,
              runSpacing: 4,
              children: [
                for (final (label, days) in dueChips)
                  chip(
                    label,
                    _due == chipOf(days!),
                    () => _dueIn(days),
                    ValueKey('dhar-due-$days'),
                  ),
                chip(
                  l10n.dhar_duePick,
                  false,
                  _pick,
                  const ValueKey('dhar-due-pick'),
                ),
                chip(
                  l10n.dhar_dueNone,
                  _due == null,
                  () => setState(() => _due = null),
                  const ValueKey('dhar-due-none'),
                ),
              ],
            ),
            if (_due != null)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(
                  dharDateWords(_due!, l10n, style),
                  key: const Key('dhar-due-shown'),
                  style: const TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            const SizedBox(height: 12),
            TextField(
              key: const Key('dhar-note'),
              controller: _note,
              maxLength: 200,
              style: const TextStyle(fontSize: 18),
              decoration: deco(l10n.dhar_note),
            ),
            SwitchListTile(
              key: const Key('dhar-private'),
              contentPadding: EdgeInsets.zero,
              title: Text(
                l10n.dhar_privateSwitch,
                style: const TextStyle(fontSize: 18),
              ),
              value: _private,
              onChanged: (v) => setState(() => _private = v),
            ),
            const SizedBox(height: 8),
            BigButton(
              key: const Key('dhar-save'),
              label: l10n.dhar_save,
              onPressed: _valid ? _save : null,
            ),
          ],
        ),
      ),
    );
  }
}
