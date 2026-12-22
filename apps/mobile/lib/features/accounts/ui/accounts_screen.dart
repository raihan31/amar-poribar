import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money.dart';
import '../../../core/money/money_format.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/theme/tokens.dart';
import '../../../domain/models/member.dart';
import '../../../ui/big_button.dart';
import '../../../ui/empty_state.dart';
import '../../family/state/family_providers.dart';
import '../../home/state/home_providers.dart';
import '../data/account_repository.dart';
import '../state/account_providers.dart';
import 'account_edit_sheet.dart';

/// "আম্মুর": the name with the possessive ending (র after a vowel sign, else এর).
String possessive(String name) {
  if (name.isEmpty) return name;
  final last = name.codeUnitAt(name.length - 1);
  // Bangla vowel signs and independent vowels (U+09BE..U+09CC, U+0985..U+0994) end in a vowel sound.
  final vowel =
      (last >= 0x09BE && last <= 0x09CC) || (last >= 0x0985 && last <= 0x0994);
  return vowel ? '$nameর' : '$nameের';
}

IconData _icon(String type) => switch (type) {
      'cash' => Icons.payments_outlined,
      'bank' => Icons.account_balance_outlined,
      'card' => Icons.credit_card_outlined,
      'other' => Icons.account_balance_wallet_outlined,
      _ => Icons.smartphone_outlined,
    };

/// Tile background and icon colour per type (Accounts.dc.html).
(Color, Color) _tint(String type) => switch (type) {
      'cash' => (const Color(0xFFFDEBCB), const Color(0xFF6B3F00)),
      'bkash' => (const Color(0xFFF4C7B8), const Color(0xFF7A2E14)),
      'nagad' => (const Color(0xFFE3D2F2), const Color(0xFF4A2670)),
      'rocket' => (const Color(0xFFE3D2F2), const Color(0xFF4A2670)),
      'upay' => (const Color(0xFFBFD8F2), const Color(0xFF173F6B)),
      'bank' => (const Color(0xFFBFD8F2), const Color(0xFF173F6B)),
      'card' => (const Color(0xFFCDE8C8), const Color(0xFF1B5E20)),
      _ => (const Color(0xFFE8DCC8), const Color(0xFF2A2118)),
    };

/// E1: accounts with running balances. Owner/Admin add, rename and archive; others read.
/// Board: Accounts.dc.html. Route `/accounts`.
class AccountsScreen extends ConsumerWidget {
  const AccountsScreen({super.key});

  Future<void> _snack(BuildContext context, String text) async =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));

  Future<void> _add(BuildContext context, WidgetRef ref) async {
    final r = await showAccountEditSheet(context);
    if (r == null || !context.mounted) return;
    final failed = context.l10n.acct_saveFailed;
    try {
      await ref.read(accountRepositoryProvider).create(
            name: r.name,
            type: r.type,
            ownerUserId: r.ownerUserId,
            openingBalancePaisa: r.openingBalancePaisa,
          );
    } catch (_) {
      if (context.mounted) await _snack(context, failed);
    }
  }

  Future<void> _edit(BuildContext context, WidgetRef ref, Account a) async {
    final r = await showAccountEditSheet(context, existing: a);
    if (r == null || !context.mounted) return;
    final failed = context.l10n.acct_saveFailed;
    final repo = ref.read(accountRepositoryProvider);
    try {
      if (r.archive) {
        await repo.archive(a.id);
      } else {
        await repo.update(
          a.id,
          name: r.name,
          ownerUserId: r.ownerUserId,
          clearOwner: r.ownerUserId == null && a.ownerUserId != null,
          openingBalancePaisa: r.openingBalancePaisa,
        );
      }
    } catch (_) {
      if (context.mounted) await _snack(context, failed);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final style = ref.watch(numeralStyleProvider);
    final accounts = ref.watch(accountsProvider).valueOrNull ?? const [];
    final members = ref.watch(membersProvider).valueOrNull ?? const <Member>[];
    final canEdit = ref.watch(canEditAccountsProvider);
    final offline = ref.watch(homeOfflineProvider);
    final scheme = Theme.of(context).colorScheme;
    final dark = Theme.of(context).brightness == Brightness.dark;
    final names = {for (final m in members) m.userId: m.name};

    final total = accounts.fold<int>(
      0,
      (s, a) => s + a.shown(offline: offline),
    );

    Widget row(Account a) {
      final bal = a.shown(offline: offline);
      final (bg, fg) = _tint(a.type);
      final ownerName = a.ownerUserId == null ? null : names[a.ownerUserId];
      final owner = a.ownerUserId == null
          ? l10n.acct_ownerAll
          : ownerName == null
              ? ''
              : possessive(ownerName);
      return Semantics(
        button: canEdit,
        child: InkWell(
          key: ValueKey('acct-${a.id}'),
          borderRadius: BorderRadius.circular(20),
          onTap: canEdit ? () => _edit(context, ref, a) : null,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            decoration: BoxDecoration(
              color: scheme.surface,
              borderRadius: BorderRadius.circular(20),
              border: Border.all(color: scheme.outlineVariant),
            ),
            child: Row(
              children: [
                Container(
                  width: 48,
                  height: 48,
                  decoration: BoxDecoration(
                    color: dark ? bg.withValues(alpha: 0.85) : bg,
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: Icon(_icon(a.type), size: 26, color: fg),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        a.name,
                        style: const TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      Wrap(
                        spacing: 8,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          Text(
                            accountTypeLabel(l10n, a.type),
                            style: TextStyle(
                              fontSize: 13,
                              color: scheme.onSurfaceVariant,
                            ),
                          ),
                          if (owner.isNotEmpty)
                            Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 8,
                                vertical: 1,
                              ),
                              decoration: BoxDecoration(
                                color: dark
                                    ? scheme.surfaceContainerHighest
                                    : AppTokens.greenTint,
                                borderRadius: BorderRadius.circular(10),
                              ),
                              child: Text(
                                owner,
                                style: const TextStyle(
                                  fontSize: 13,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                        ],
                      ),
                    ],
                  ),
                ),
                Text(
                  formatMoney(Money(bal), style: style),
                  key: ValueKey('acct-balance-${a.id}'),
                  style: TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.w700,
                    color: bal < 0 ? AppTokens.danger : null,
                  ),
                ),
              ],
            ),
          ),
        ),
      );
    }

    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(12, 12, 12, 12),
                children: [
                  Row(
                    children: [
                      IconButton(
                        tooltip: 'পেছনে',
                        iconSize: 28,
                        constraints: const BoxConstraints.tightFor(
                          width: 56,
                          height: 56,
                        ),
                        onPressed: () => context.canPop()
                            ? context.pop()
                            : context.go('/home'),
                        icon: const Icon(Icons.chevron_left),
                      ),
                      Text(
                        l10n.acct_title,
                        style: const TextStyle(
                          fontSize: 26,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ],
                  ),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    child: Text(
                      l10n.acct_subtitle,
                      style: TextStyle(
                        fontSize: 15,
                        color: scheme.onSurfaceVariant,
                      ),
                    ),
                  ),
                  const SizedBox(height: 12),
                  Container(
                    margin: const EdgeInsets.symmetric(horizontal: 8),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 16,
                      vertical: 14,
                    ),
                    decoration: BoxDecoration(
                      color: AppTokens.green,
                      borderRadius: BorderRadius.circular(20),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          l10n.acct_total,
                          style: const TextStyle(
                            fontSize: 14,
                            color: Colors.white,
                          ),
                        ),
                        Text(
                          formatMoney(Money(total), style: style),
                          key: const ValueKey('acct-total'),
                          style: const TextStyle(
                            fontSize: 34,
                            fontWeight: FontWeight.w700,
                            height: 1.1,
                            color: Colors.white,
                          ),
                        ),
                        if (offline)
                          Text(
                            l10n.acct_asOfLast,
                            style: const TextStyle(
                              fontSize: 13,
                              color: Colors.white,
                            ),
                          ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 12),
                  if (accounts.isEmpty)
                    SizedBox(
                      height: 220,
                      child: EmptyState(
                        icon: Icons.account_balance_wallet_outlined,
                        message: l10n.acct_empty,
                        speakHint: false,
                      ),
                    )
                  else
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                      child: Column(
                        children: [
                          for (final a in accounts) ...[
                            row(a),
                            const SizedBox(height: 8),
                          ],
                        ],
                      ),
                    ),
                ],
              ),
            ),
            if (canEdit)
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
                child: BigButton(
                  label: l10n.acct_add,
                  icon: Icons.add,
                  onPressed: () => _add(context, ref),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
