import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money.dart';
import '../../../core/money/money_format.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/theme/tokens.dart';
import '../../../l10n/gen/app_localizations.dart';
import '../../../ui/big_button.dart';
import '../../family/state/family_providers.dart';
import '../../transactions/widgets/amount_keypad.dart';
import '../data/account_repository.dart';

/// What the sheet hands back: new values, or a request to archive.
class AccountSheetResult {
  const AccountSheetResult({
    this.name = '',
    this.type = 'cash',
    this.ownerUserId,
    this.openingBalancePaisa = 0,
    this.archive = false,
  });

  final String name;
  final String type;
  final String? ownerUserId;
  final int openingBalancePaisa;
  final bool archive;
}

/// The word for an account type (FR-ACC-01).
String accountTypeLabel(AppLocalizations l10n, String type) => switch (type) {
      'cash' => l10n.acct_type_cash,
      'bkash' => l10n.acct_type_bkash,
      'nagad' => l10n.acct_type_nagad,
      'rocket' => l10n.acct_type_rocket,
      'upay' => l10n.acct_type_upay,
      'bank' => l10n.acct_type_bank,
      'card' => l10n.acct_type_card,
      _ => l10n.acct_type_other,
    };

/// "+ নতুন অ্যাকাউন্ট" ([existing] null) or the edit sheet of one account (name, owner, archive).
Future<AccountSheetResult?> showAccountEditSheet(
  BuildContext context, {
  Account? existing,
}) =>
    showModalBottomSheet<AccountSheetResult>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => AccountEditSheet(existing: existing),
    );

class AccountEditSheet extends ConsumerStatefulWidget {
  const AccountEditSheet({super.key, this.existing});

  final Account? existing;

  @override
  ConsumerState<AccountEditSheet> createState() => _AccountEditSheetState();
}

class _AccountEditSheetState extends ConsumerState<AccountEditSheet> {
  late String _type = widget.existing?.type ?? 'cash';
  late String? _owner = widget.existing?.ownerUserId;
  late String _digits = widget.existing == null
      ? ''
      : '${widget.existing!.openingBalancePaisa ~/ 100}'.replaceFirst('0', '');
  late final _name = TextEditingController(text: widget.existing?.name ?? '');
  bool _confirmArchive = false;

  static const _maxDigits = 9;

  bool get _isNew => widget.existing == null;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  void _type1(String d) {
    final next = (_digits + d).replaceFirst(RegExp('^0+'), '');
    if (next.length > _maxDigits) return;
    setState(() => _digits = next);
  }

  void _back() {
    if (_digits.isEmpty) return;
    setState(() => _digits = _digits.substring(0, _digits.length - 1));
  }

  void _save() {
    final l10n = context.l10n;
    final typed = _name.text.trim();
    Navigator.pop(
      context,
      AccountSheetResult(
        name: typed.isEmpty ? accountTypeLabel(l10n, _type) : typed,
        type: _type,
        ownerUserId: _owner,
        openingBalancePaisa:
            _digits.isEmpty ? 0 : Money.fromTaka(int.parse(_digits)).paisa,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final style = ref.watch(numeralStyleProvider);
    final members = ref.watch(membersProvider).valueOrNull ?? const [];
    final scheme = Theme.of(context).colorScheme;
    final taka = _digits.isEmpty ? 0 : int.parse(_digits);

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

    if (_confirmArchive) {
      return Padding(
        padding: const EdgeInsets.fromLTRB(20, 20, 20, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              l10n.acct_archiveTitle,
              style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 8),
            Text(
              l10n.acct_archiveBody,
              style: TextStyle(fontSize: 17, color: scheme.onSurfaceVariant),
            ),
            const SizedBox(height: 16),
            BigButton(
              label: l10n.acct_archiveYes,
              style: BigButtonStyle.danger,
              onPressed: () => Navigator.pop(
                context,
                const AccountSheetResult(archive: true),
              ),
            ),
            const SizedBox(height: 8),
            BigButton(
              label: l10n.acct_archiveNo,
              style: BigButtonStyle.outline,
              onPressed: () => setState(() => _confirmArchive = false),
            ),
          ],
        ),
      );
    }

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
              _isNew ? l10n.acct_new : l10n.acct_editTitle,
              style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700),
            ),
            if (_isNew) ...[
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 4,
                children: [
                  for (final t in accountTypes)
                    chip(
                      accountTypeLabel(l10n, t),
                      _type == t,
                      () => setState(() => _type = t),
                      ValueKey('acct-type-$t'),
                    ),
                ],
              ),
            ],
            const SizedBox(height: 12),
            TextField(
              key: const ValueKey('acct-name'),
              controller: _name,
              style: const TextStyle(fontSize: 18),
              decoration: InputDecoration(hintText: l10n.acct_nameHint),
            ),
            const SizedBox(height: 12),
            Text(
              l10n.acct_ownerPick,
              style: TextStyle(fontSize: 15, color: scheme.onSurfaceVariant),
            ),
            const SizedBox(height: 4),
            Wrap(
              spacing: 8,
              runSpacing: 4,
              children: [
                chip(
                  l10n.acct_ownerAll,
                  _owner == null,
                  () => setState(() => _owner = null),
                  const ValueKey('acct-owner-all'),
                ),
                for (final m in members)
                  chip(
                    m.name,
                    _owner == m.userId,
                    () => setState(() => _owner = m.userId),
                    ValueKey('acct-owner-${m.userId}'),
                  ),
              ],
            ),
            const SizedBox(height: 12),
            Text(
              l10n.acct_opening,
              style: TextStyle(fontSize: 15, color: scheme.onSurfaceVariant),
            ),
            Center(
              child: Text(
                formatMoney(Money.fromTaka(taka), style: style),
                key: const ValueKey('acct-opening'),
                style: const TextStyle(
                  fontSize: 32,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
            const SizedBox(height: 8),
            AmountKeypad(style: style, onDigits: _type1, onBackspace: _back),
            const SizedBox(height: 12),
            BigButton(
              label: _isNew ? l10n.acct_add : l10n.acct_save,
              onPressed: _save,
            ),
            if (!_isNew) ...[
              const SizedBox(height: 8),
              BigButton(
                label: l10n.acct_archive,
                style: BigButtonStyle.outline,
                onPressed: () => setState(() => _confirmArchive = true),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
