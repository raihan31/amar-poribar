import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money.dart';
import '../../../core/money/money_format.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/theme/tokens.dart';
import '../../../ui/app_header.dart';
import '../../../ui/status_chip.dart';
import '../state/dhar_providers.dart';
import 'dhar_edit_sheet.dart';
import 'dhar_format.dart';
import 'repayment_sheet.dart';

/// E8 · money lent and borrowed (route `/dhar`). Board: Dhar.dc.html. Two tabs, a total, one row
/// per person with a status chip (icon and word), "ফেরত পেয়েছি" settles with one tap
/// (FR-LEND-01..04). Dhar never counts as spending.
class DharScreen extends ConsumerStatefulWidget {
  const DharScreen({super.key});

  static const double tabHeight = 52;
  static const double buttonHeight = 64;

  @override
  ConsumerState<DharScreen> createState() => _DharScreenState();
}

class _DharScreenState extends ConsumerState<DharScreen> {
  DharDirection _tab = DharDirection.lent;
  String? _selected;
  String? _message;

  @override
  void initState() {
    super.initState();
    unawaited(_refresh());
  }

  Future<void> _refresh() async {
    try {
      await ref.read(dharRepositoryProvider).refresh();
    } catch (_) {
      // Offline: the cache is shown.
    }
  }

  Future<void> _run(Future<void> Function() body) async {
    try {
      await body();
      if (mounted) setState(() => _message = null);
    } catch (_) {
      if (mounted) setState(() => _message = context.l10n.dhar_failed);
    }
  }

  String get _today => dayKey(ref.read(dharTodayProvider));

  Future<void> _new() async {
    final draft = await showDharEditSheet(context, direction: _tab);
    if (draft == null) return;
    await _run(() => ref.read(dharRepositoryProvider).save(draft));
  }

  Future<void> _edit(DharEntry e) async {
    final draft =
        await showDharEditSheet(context, direction: e.direction, existing: e);
    if (draft == null) return;
    await _run(() => ref.read(dharRepositoryProvider).save(draft, id: e.id));
  }

  Future<void> _part(DharEntry e) async {
    final paisa = await showRepaymentSheet(context, e);
    if (paisa == null) return;
    await _run(
      () => ref
          .read(dharRepositoryProvider)
          .addRepayment(e.id, paisa, date: _today),
    );
  }

  Future<void> _settle(DharEntry e) =>
      _run(() => ref.read(dharRepositoryProvider).settle(e.id, date: _today));

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final style = ref.watch(numeralStyleProvider);
    final today = ref.watch(dharTodayProvider);
    final all = ref.watch(dharEntriesProvider).valueOrNull ?? const [];
    String taka(int p) => formatMoney(Money(p), style: style);
    final lent = _tab == DharDirection.lent;

    // Open entries first in the order given; settled ones last.
    final inTab = [
      for (final e in all)
        if (e.direction == _tab) e,
    ];
    final rows = [
      ...inTab.where((e) => e.remainingPaisa > 0),
      ...inTab.where((e) => e.remainingPaisa <= 0),
    ];
    final open = rows.where((e) => e.remainingPaisa > 0).toList();
    DharEntry? selected;
    for (final e in open) {
      if (e.id == _selected) selected = e;
    }
    selected ??= open.isEmpty ? null : open.first;

    return Scaffold(
      backgroundColor: AppTokens.bg,
      body: SafeArea(
        child: Column(
          children: [
            AppHeader(title: l10n.dhar_title),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 20),
              child: Row(
                children: [
                  Expanded(
                    child: _Tab(
                      key: const Key('dhar-tab-lent'),
                      label: l10n.dhar_tabLent,
                      selected: lent,
                      onTap: () => setState(() => _tab = DharDirection.lent),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: _Tab(
                      key: const Key('dhar-tab-borrowed'),
                      label: l10n.dhar_tabBorrowed,
                      selected: !lent,
                      onTap: () =>
                          setState(() => _tab = DharDirection.borrowed),
                    ),
                  ),
                ],
              ),
            ),
            Container(
              margin: const EdgeInsets.fromLTRB(20, 12, 20, 0),
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
              width: double.infinity,
              decoration: BoxDecoration(
                color: AppTokens.green,
                borderRadius: BorderRadius.circular(20),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    lent ? l10n.dhar_totalLent : l10n.dhar_totalBorrowed,
                    style:
                        const TextStyle(fontSize: 14, color: AppTokens.white),
                  ),
                  Text(
                    taka(dharTotal(all, _tab)),
                    key: const Key('dhar-total'),
                    style: const TextStyle(
                      fontSize: 34,
                      height: 1.1,
                      fontWeight: FontWeight.w700,
                      color: AppTokens.white,
                    ),
                  ),
                ],
              ),
            ),
            Expanded(
              child: rows.isEmpty
                  ? Center(
                      child: Padding(
                        padding: const EdgeInsets.all(24),
                        child: Text(
                          lent ? l10n.dhar_emptyLent : l10n.dhar_emptyBorrowed,
                          textAlign: TextAlign.center,
                          style: const TextStyle(
                            fontSize: 18,
                            color: AppTokens.muted,
                          ),
                        ),
                      ),
                    )
                  : ListView.separated(
                      padding: const EdgeInsets.fromLTRB(20, 12, 20, 8),
                      itemCount: rows.length,
                      separatorBuilder: (_, __) => const SizedBox(height: 8),
                      itemBuilder: (_, i) {
                        final e = rows[i];
                        final status = e.status(today);
                        final isSel = selected?.id == e.id;
                        return _Row(
                          key: ValueKey('dhar-row-${e.id}'),
                          entry: e,
                          status: status,
                          selected: isSel,
                          dueLine: dharDueLine(e, status, l10n, style),
                          chip: _chip(e, status, today),
                          amount: taka(e.remainingPaisa),
                          privateLabel: l10n.dhar_private,
                          onTap: () => setState(() => _selected = e.id),
                          actions: isSel && e.remainingPaisa > 0
                              ? [
                                  _Small(
                                    key: const Key('dhar-part'),
                                    label: lent
                                        ? l10n.dhar_partLent
                                        : l10n.dhar_partBorrowed,
                                    onTap: () => _part(e),
                                  ),
                                  _Small(
                                    key: const Key('dhar-edit'),
                                    label: l10n.dhar_edit,
                                    onTap: () => _edit(e),
                                  ),
                                ]
                              : const [],
                        );
                      },
                    ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 4, 20, 8),
              child: Row(
                children: [
                  const Icon(
                    Icons.lock_outline,
                    size: 20,
                    color: AppTokens.muted,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      l10n.dhar_privacy,
                      style:
                          const TextStyle(fontSize: 14, color: AppTokens.muted),
                    ),
                  ),
                ],
              ),
            ),
            if (_message != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
                child: Text(
                  _message!,
                  key: const Key('dhar-message'),
                  style:
                      const TextStyle(fontSize: 15, color: AppTokens.dangerInk),
                ),
              ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
              child: Row(
                children: [
                  Expanded(
                    child: _Big(
                      key: const Key('dhar-settle'),
                      label: lent
                          ? l10n.dhar_settleLent
                          : l10n.dhar_settleBorrowed,
                      icon: Icons.check,
                      filled: false,
                      onTap: selected == null ? null : () => _settle(selected!),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: _Big(
                      key: const Key('dhar-new'),
                      label: l10n.dhar_new,
                      icon: Icons.add,
                      filled: true,
                      onTap: _new,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _chip(DharEntry e, DharStatus status, DateTime today) {
    final l10n = context.l10n;
    final style = ref.watch(numeralStyleProvider);
    final lent = e.direction == DharDirection.lent;
    return switch (status) {
      DharStatus.open =>
        StatusChip(kind: StatusKind.neutral, label: l10n.dhar_statusOpen),
      DharStatus.partlyPaid => StatusChip(
          kind: StatusKind.ok,
          label: lent ? l10n.dhar_statusPartLent : l10n.dhar_statusPartBorrowed,
        ),
      DharStatus.settled =>
        StatusChip(kind: StatusKind.ok, label: l10n.dhar_statusSettled),
      DharStatus.overdue => StatusChip(
          kind: StatusKind.bad,
          label: dharDaysWords(e, today, l10n, style) ?? l10n.dhar_statusOpen,
        ),
    };
  }
}

class _Tab extends StatelessWidget {
  const _Tab({
    super.key,
    required this.label,
    required this.selected,
    required this.onTap,
  });
  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Semantics(
        button: true,
        selected: selected,
        label: label,
        excludeSemantics: true,
        onTap: onTap,
        child: Material(
          color: selected ? AppTokens.greenTint : AppTokens.white,
          shape: StadiumBorder(
            side: BorderSide(
              color: selected ? AppTokens.green : AppTokens.inputBorder,
              width: selected ? 3 : 2,
            ),
          ),
          child: InkWell(
            customBorder: const StadiumBorder(),
            onTap: onTap,
            child: SizedBox(
              height: DharScreen.tabHeight,
              child: Center(
                child: Text(
                  selected ? '✓ $label' : label,
                  style: TextStyle(
                    fontSize: 17,
                    fontWeight: selected ? FontWeight.w700 : FontWeight.w600,
                    color: selected ? AppTokens.green : AppTokens.ink,
                  ),
                ),
              ),
            ),
          ),
        ),
      );
}

class _Big extends StatelessWidget {
  const _Big({
    super.key,
    required this.label,
    required this.icon,
    required this.filled,
    required this.onTap,
  });
  final String label;
  final IconData icon;
  final bool filled;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final fg = filled ? AppTokens.white : AppTokens.green;
    return Semantics(
      button: true,
      enabled: onTap != null,
      label: label,
      excludeSemantics: true,
      onTap: onTap,
      child: Opacity(
        opacity: onTap == null ? 0.5 : 1,
        child: Material(
          color: filled ? AppTokens.green : AppTokens.white,
          shape: StadiumBorder(
            side: filled
                ? BorderSide.none
                : const BorderSide(color: AppTokens.green, width: 3),
          ),
          child: InkWell(
            customBorder: const StadiumBorder(),
            onTap: onTap,
            child: SizedBox(
              height: DharScreen.buttonHeight,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(icon, color: fg, size: 24),
                  const SizedBox(width: 6),
                  Flexible(
                    child: Text(
                      label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 17,
                        fontWeight: FontWeight.w700,
                        color: fg,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _Small extends StatelessWidget {
  const _Small({super.key, required this.label, required this.onTap});
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => TextButton(
        onPressed: onTap,
        style: TextButton.styleFrom(
          minimumSize: const Size(AppTokens.touchMin, AppTokens.touchMin),
          foregroundColor: AppTokens.green,
        ),
        child: Text(
          label,
          style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
        ),
      );
}

class _Row extends StatelessWidget {
  const _Row({
    super.key,
    required this.entry,
    required this.status,
    required this.selected,
    required this.dueLine,
    required this.chip,
    required this.amount,
    required this.privateLabel,
    required this.onTap,
    required this.actions,
  });

  final DharEntry entry;
  final DharStatus status;
  final bool selected;
  final String dueLine;
  final Widget chip;
  final String amount;
  final String privateLabel;
  final VoidCallback onTap;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    final name = entry.personName;
    final initial = name.isEmpty ? '?' : name.characters.first;
    final colors = AppTokens.avatars[
        (name.isEmpty ? 0 : name.codeUnitAt(0)) % AppTokens.avatars.length];
    final overdue = status == DharStatus.overdue;
    return Semantics(
      container: true,
      button: true,
      selected: selected,
      onTap: onTap,
      child: Material(
        color: AppTokens.white,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(20),
          side: BorderSide(
            color: overdue
                ? AppTokens.danger
                : (selected ? AppTokens.green : AppTokens.border),
            width: selected && !overdue ? 2 : 1,
          ),
        ),
        child: InkWell(
          customBorder: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(20),
          ),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Container(
                      width: 48,
                      height: 48,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        color: colors.bg,
                        shape: BoxShape.circle,
                      ),
                      child: Text(
                        initial,
                        style: TextStyle(
                          fontSize: 20,
                          fontWeight: FontWeight.w700,
                          color: colors.fg,
                        ),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Flexible(
                                child: Text(
                                  name,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontSize: 18,
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                              ),
                              if (entry.isPrivate)
                                Padding(
                                  padding: const EdgeInsets.only(left: 6),
                                  child: Semantics(
                                    label: privateLabel,
                                    child: const Icon(
                                      Icons.lock_outline,
                                      size: 16,
                                      color: AppTokens.muted,
                                    ),
                                  ),
                                ),
                            ],
                          ),
                          Text(
                            dueLine,
                            style: const TextStyle(
                              fontSize: 13,
                              color: AppTokens.muted,
                            ),
                          ),
                          const SizedBox(height: 4),
                          chip,
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      amount,
                      key: Key('dhar-amount-${entry.id}'),
                      style: const TextStyle(
                        fontSize: 19,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ],
                ),
                if (actions.isNotEmpty)
                  Row(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: actions,
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
