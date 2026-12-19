import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/theme/tokens.dart';
import '../../../data/database/database.dart';
import '../../family/state/family_providers.dart';
import '../../home/state/home_providers.dart';
import '../../transactions/state/add_expense_controller.dart';
import '../data/category_repository.dart';
import 'category_edit_sheet.dart';
import 'category_icon_ids.dart';

/// E2 · Categories (route `/categories`). Board: Categories.dc.html. Add, rename, choose an icon,
/// hide. Default categories are never deleted, only hidden; there is no delete in P2.
class CategoriesScreen extends ConsumerStatefulWidget {
  const CategoriesScreen({super.key});

  @override
  ConsumerState<CategoriesScreen> createState() => _CategoriesScreenState();
}

class _CategoriesScreenState extends ConsumerState<CategoriesScreen> {
  String _kind = 'expense';

  /// Pickers (A4, D4) and names read the cache through these providers; refresh them after a change.
  void _invalidatePickers() {
    ref.invalidate(addCategoriesProvider);
    ref.invalidate(categoryNamesProvider);
  }

  Future<void> _run(Future<void> Function() change) async {
    try {
      await change();
      _invalidatePickers();
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(context.l10n.cat_saveFailed)));
    }
  }

  Future<void> _edit(CachedCategory c) async {
    final r = await showCategoryEditSheet(context, category: c);
    if (r == null) return;
    final repo = ref.read(categoryRepositoryProvider);
    await _run(
      () => repo.update(
        c.id,
        nameBn: r.nameBn == c.nameBn ? null : r.nameBn,
        nameEn: r.nameEn == c.nameEn ? null : r.nameEn,
        icon: r.icon == c.icon ? null : r.icon,
        isHidden: r.isHidden == c.isHidden ? null : r.isHidden,
      ),
    );
  }

  Future<void> _add() async {
    final r = await showCategoryEditSheet(context);
    if (r == null) return;
    final repo = ref.read(categoryRepositoryProvider);
    await _run(
      () => repo.create(
        kind: _kind,
        nameBn: r.nameBn,
        nameEn: r.nameEn,
        icon: r.icon,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final canEdit = ref.watch(currentRoleProvider).canEditAll;
    final all = ref.watch(addCategoriesProvider).valueOrNull ??
        const <CachedCategory>[];
    final cats = [
      for (final c in all)
        if (c.kind == _kind) c,
    ];
    final incomeNames = [
      for (final c in all)
        if (c.kind == 'income' && !c.isHidden) c.nameBn,
    ];

    return Scaffold(
      backgroundColor: AppTokens.bg,
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 12, 12, 0),
              child: Row(
                children: [
                  IconButton(
                    key: const Key('cat_back'),
                    tooltip: l10n.cat_back,
                    iconSize: 28,
                    constraints:
                        const BoxConstraints(minWidth: 56, minHeight: 56),
                    onPressed: () =>
                        context.canPop() ? context.pop() : context.go('/'),
                    icon: const Icon(Icons.chevron_left),
                  ),
                  Text(
                    l10n.cat_title,
                    style: const TextStyle(
                      fontSize: 26,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 20),
              child: Row(
                children: [
                  Expanded(
                    child: _Tab(
                      key: const Key('cat_tab_expense'),
                      label: l10n.cat_tabExpense,
                      selected: _kind == 'expense',
                      onTap: () => setState(() => _kind = 'expense'),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: _Tab(
                      key: const Key('cat_tab_income'),
                      label: l10n.cat_tabIncome,
                      selected: _kind == 'income',
                      onTap: () => setState(() => _kind = 'income'),
                    ),
                  ),
                ],
              ),
            ),
            if (canEdit)
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 10, 20, 0),
                child: Text(
                  l10n.cat_hint,
                  style: const TextStyle(fontSize: 14, color: AppTokens.muted),
                ),
              ),
            Expanded(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(20, 10, 20, 8),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    GridView.builder(
                      key: const Key('cat_grid'),
                      shrinkWrap: true,
                      physics: const NeverScrollableScrollPhysics(),
                      gridDelegate:
                          const SliverGridDelegateWithFixedCrossAxisCount(
                        crossAxisCount: 3,
                        mainAxisSpacing: 8,
                        crossAxisSpacing: 8,
                        mainAxisExtent: 100,
                      ),
                      itemCount: cats.length,
                      itemBuilder: (_, i) => _Cell(
                        category: cats[i],
                        hiddenLabel: l10n.cat_hidden,
                        onTap: canEdit ? () => _edit(cats[i]) : null,
                      ),
                    ),
                    if (_kind == 'expense' && incomeNames.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      Container(
                        width: double.infinity,
                        padding: const EdgeInsets.symmetric(
                          horizontal: 14,
                          vertical: 12,
                        ),
                        decoration: BoxDecoration(
                          color: AppTokens.white,
                          borderRadius: BorderRadius.circular(18),
                          border: Border.all(color: AppTokens.border),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              l10n.cat_incomeCardTitle,
                              style: const TextStyle(
                                fontSize: 16,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              incomeNames.join(' · '),
                              style: const TextStyle(
                                fontSize: 15,
                                color: AppTokens.muted,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
            if (canEdit)
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
                child: SizedBox(
                  width: double.infinity,
                  height: 64,
                  child: FilledButton.icon(
                    key: const Key('cat_new'),
                    onPressed: _add,
                    icon: const Icon(Icons.add, size: 26),
                    label: Text(l10n.cat_new),
                    style: FilledButton.styleFrom(
                      backgroundColor: AppTokens.green,
                      foregroundColor: AppTokens.white,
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
  Widget build(BuildContext context) {
    final shape = RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(26),
      side: BorderSide(
        color: selected ? AppTokens.green : AppTokens.inputBorder,
        width: selected ? 3 : 2,
      ),
    );
    return Semantics(
      button: true,
      selected: selected,
      label: label,
      excludeSemantics: true,
      onTap: onTap,
      child: Material(
        color: selected ? AppTokens.greenTint : AppTokens.white,
        shape: shape,
        child: InkWell(
          customBorder: shape,
          onTap: onTap,
          child: SizedBox(
            height: 52,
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
}

class _Cell extends StatelessWidget {
  const _Cell({
    required this.category,
    required this.hiddenLabel,
    required this.onTap,
  });

  final CachedCategory category;
  final String hiddenLabel;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final hidden = category.isHidden;
    final shape = RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(20),
      side: const BorderSide(color: AppTokens.inputBorder, width: 2),
    );
    final fg = hidden ? AppTokens.muted : AppTokens.ink;
    return Semantics(
      button: onTap != null,
      label: hidden ? '${category.nameBn}, $hiddenLabel' : category.nameBn,
      excludeSemantics: true,
      onTap: onTap,
      child: Material(
        color: hidden ? const Color(0xFFF1E6D3) : AppTokens.white,
        shape: shape,
        child: InkWell(
          key: Key('cat_${category.id}'),
          customBorder: shape,
          onTap: onTap,
          onLongPress: onTap,
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(
                hidden
                    ? Icons.visibility_off_outlined
                    : categoryIconFor(key: category.key, icon: category.icon),
                size: 32,
                color: fg,
              ),
              const SizedBox(height: 6),
              Text(
                category.nameBn,
                textAlign: TextAlign.center,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.w600,
                  color: fg,
                ),
              ),
              if (hidden)
                Text(
                  hiddenLabel,
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                    color: fg,
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
