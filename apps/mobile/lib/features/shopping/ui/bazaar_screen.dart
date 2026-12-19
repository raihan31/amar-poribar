import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../app/redirects.dart';
import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money.dart';
import '../../../core/money/money_format.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/money/parse_taka.dart';
import '../../../core/theme/tokens.dart';
import '../../../presentation/providers/auth_provider.dart';
import '../../../ui/app_header.dart';
import '../../family/state/family_providers.dart';
import '../../transactions/ui/add_expense_screen.dart' show AddExpensePrefill;
import '../domain/item_splitter.dart';
import '../state/shopping_providers.dart';

/// F5 · the family's shared bazaar list (route `/bazaar`). Board: Bazaar.dc.html.
/// Rows are 64 dp with a 40 dp tick box; typing or speaking adds a line; the checked lines'
/// estimates add up to a draft expense for D4 (FR-SHOP-01..03).
class BazaarScreen extends ConsumerStatefulWidget {
  const BazaarScreen({super.key});

  static const double rowHeight = 64;
  static const double checkSize = 40;
  static const double bottomHeight = 72;

  @override
  ConsumerState<BazaarScreen> createState() => _BazaarScreenState();
}

class _BazaarScreenState extends ConsumerState<BazaarScreen> {
  final _text = TextEditingController();
  final _price = TextEditingController();
  String? _message;
  bool _listening = false;

  @override
  void dispose() {
    _text.dispose();
    _price.dispose();
    super.dispose();
  }

  Future<void> _addTyped() async {
    final split = splitShoppingText(_text.text);
    if (split.name.isEmpty) return;
    final price = parseTakaInput(_price.text)?.paisa;
    _text.clear();
    _price.clear();
    await _add(split.name, split.qty, price);
  }

  Future<void> _add(String name, String? qty, int? price) async {
    try {
      await ref.read(shoppingRepositoryProvider).add(name, qty, price);
      if (mounted) setState(() => _message = null);
    } catch (_) {
      if (mounted) setState(() => _message = context.l10n.shop_noList);
    }
  }

  Future<void> _listen() async {
    final l10n = context.l10n;
    final voice = ref.read(voiceServiceProvider);
    setState(() {
      _listening = true;
      _message = null;
    });
    var heard = false;
    try {
      if (!await voice.init()) {
        if (mounted) setState(() => _message = l10n.shop_micFailed);
        return;
      }
      await voice.listen(
        (text) {
          final split = splitShoppingText(text);
          if (split.name.isEmpty) return;
          heard = true;
          _add(split.name, split.qty, null);
        },
        onError: (_) {},
      );
    } finally {
      if (mounted) {
        setState(() {
          _listening = false;
          if (!heard) _message = l10n.shop_micFailed;
        });
      }
    }
  }

  Future<void> _writeExpense(String listId) async {
    final draft =
        await ref.read(shoppingRepositoryProvider).toExpenseDraft(listId);
    if (!mounted) return;
    unawaited(
      context.push(
        Routes.add,
        extra: AddExpensePrefill(
          amountPaisa: draft.amountPaisa,
          categoryKey: draft.categoryKey,
          note: draft.note,
        ),
      ),
    );
  }

  Future<void> _finish(String listId) async {
    await ref.read(shoppingRepositoryProvider).finishList(listId);
    ref.invalidate(shoppingListIdProvider);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final style = ref.watch(numeralStyleProvider);
    String taka(int paisa) => formatMoney(Money(paisa), style: style);
    String count(int n) =>
        style == NumeralStyle.bangla ? toBanglaDigits('$n') : '$n';

    final listId = ref.watch(shoppingListIdProvider).valueOrNull;
    final items = ref.watch(shoppingItemsProvider).valueOrNull ?? const [];
    final members = ref.watch(membersProvider).valueOrNull ?? const [];
    final role = ref.watch(currentRoleFutureProvider).valueOrNull;
    String who(String userId) {
      for (final m in members) {
        if (m.userId == userId) return m.name;
      }
      return '';
    }

    final bought = items.where((i) => i.checked).length;
    final left = items.length - bought;
    final boughtTotal = checkedTotal(items);
    final canWrite = role?.canWriteLedger ?? true;

    return Scaffold(
      backgroundColor: AppTokens.bg,
      body: SafeArea(
        child: Column(
          children: [
            AppHeader(
              title: l10n.shop_title,
              actions: [
                if (listId != null && items.isNotEmpty)
                  TextButton(
                    key: const Key('shop-finish'),
                    onPressed: () => _finish(listId),
                    style: TextButton.styleFrom(
                      minimumSize: const Size(AppTokens.touchMin, 48),
                      foregroundColor: AppTokens.green,
                    ),
                    child: Text(
                      l10n.shop_finish,
                      style: const TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
              ],
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(24, 0, 20, 12),
              child: Align(
                alignment: Alignment.centerLeft,
                child: Text(
                  l10n.shop_subtitle,
                  style: const TextStyle(fontSize: 15, color: AppTokens.muted),
                ),
              ),
            ),
            Expanded(
              child: items.isEmpty
                  ? Center(
                      child: Padding(
                        padding: const EdgeInsets.all(24),
                        child: Text(
                          l10n.shop_empty,
                          textAlign: TextAlign.center,
                          style: const TextStyle(
                            fontSize: 18,
                            color: AppTokens.muted,
                          ),
                        ),
                      ),
                    )
                  : ListView.separated(
                      padding: const EdgeInsets.symmetric(horizontal: 20),
                      itemCount: items.length,
                      separatorBuilder: (_, __) => const SizedBox(height: 8),
                      itemBuilder: (_, i) {
                        final item = items[i];
                        final name = who(item.addedBy);
                        return _ItemRow(
                          key: ValueKey('shop-row-${item.id}'),
                          item: item,
                          adder: name,
                          subtitle: item.checked
                              ? l10n.shop_rowBought(name)
                              : l10n.shop_rowPending(name),
                          price: item.estPricePaisa == null
                              ? null
                              : taka(item.estPricePaisa!),
                          onToggle: () => ref
                              .read(shoppingRepositoryProvider)
                              .toggle(item.id),
                          onRemove: () => ref
                              .read(shoppingRepositoryProvider)
                              .remove(item.id),
                          removeLabel: l10n.shop_remove(item.name),
                          checkedLabel: l10n.shop_checked,
                          uncheckedLabel: l10n.shop_unchecked,
                        );
                      },
                    ),
            ),
            if (items.isNotEmpty)
              Container(
                key: const Key('shop-summary'),
                margin: const EdgeInsets.fromLTRB(20, 12, 20, 0),
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 14,
                ),
                decoration: BoxDecoration(
                  color: AppTokens.greenTint,
                  borderRadius: BorderRadius.circular(20),
                ),
                child: DefaultTextStyle(
                  style: const TextStyle(color: AppTokens.deepGreen),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Flexible(
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          alignment: Alignment.centerLeft,
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                l10n.shop_boughtCount(count(bought)),
                                style: const TextStyle(fontSize: 14),
                              ),
                              Text(
                                taka(boughtTotal),
                                key: const Key('shop-bought-total'),
                                style: const TextStyle(
                                  fontSize: 26,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Flexible(
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          alignment: Alignment.centerRight,
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.end,
                            children: [
                              Text(
                                l10n.shop_leftCount(count(left)),
                                style: const TextStyle(fontSize: 14),
                              ),
                              Text(
                                l10n.shop_estimate(taka(remainingTotal(items))),
                                key: const Key('shop-left-total'),
                                style: const TextStyle(
                                  fontSize: 20,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            if (_message != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 8, 20, 0),
                child: Text(
                  _message!,
                  key: const Key('shop-message'),
                  style: const TextStyle(
                    fontSize: 15,
                    color: AppTokens.dangerInk,
                  ),
                ),
              ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 12, 20, 0),
              child: Row(
                children: [
                  Expanded(
                    child: TextField(
                      key: const Key('shop-input'),
                      controller: _text,
                      style: const TextStyle(fontSize: 18),
                      textInputAction: TextInputAction.done,
                      onSubmitted: (_) => _addTyped(),
                      decoration: InputDecoration(
                        hintText: l10n.shop_addHint,
                        filled: true,
                        fillColor: AppTokens.white,
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(16),
                          borderSide:
                              const BorderSide(color: AppTokens.inputBorder),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  SizedBox(
                    width: 92,
                    child: TextField(
                      key: const Key('shop-price'),
                      controller: _price,
                      keyboardType: TextInputType.number,
                      style: const TextStyle(fontSize: 18),
                      onSubmitted: (_) => _addTyped(),
                      decoration: InputDecoration(
                        hintText: l10n.shop_priceHint,
                        filled: true,
                        fillColor: AppTokens.white,
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(16),
                          borderSide:
                              const BorderSide(color: AppTokens.inputBorder),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 4),
                  Semantics(
                    button: true,
                    label: l10n.shop_add,
                    excludeSemantics: true,
                    child: IconButton(
                      key: const Key('shop-add'),
                      onPressed: _addTyped,
                      iconSize: 28,
                      constraints: const BoxConstraints(
                        minWidth: AppTokens.primaryMin,
                        minHeight: AppTokens.primaryMin,
                      ),
                      icon:
                          const Icon(Icons.add_circle, color: AppTokens.green),
                    ),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 10, 20, 0),
              child: Row(
                children: [
                  Semantics(
                    button: true,
                    label: l10n.shop_mic,
                    excludeSemantics: true,
                    onTap: _listen,
                    child: Material(
                      color: AppTokens.amber,
                      shape: const CircleBorder(),
                      child: InkWell(
                        key: const Key('shop-mic'),
                        customBorder: const CircleBorder(),
                        onTap: _listening ? null : _listen,
                        child: const SizedBox(
                          width: BazaarScreen.bottomHeight,
                          height: BazaarScreen.bottomHeight,
                          child: Icon(
                            Icons.mic,
                            size: 34,
                            color: AppTokens.ink,
                          ),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Semantics(
                      container: true,
                      button: true,
                      enabled: canWrite && listId != null && boughtTotal > 0,
                      label: l10n.shop_writeExpense(taka(boughtTotal)),
                      excludeSemantics: true,
                      onTap:
                          listId == null ? null : () => _writeExpense(listId),
                      child: Opacity(
                        opacity: canWrite && boughtTotal > 0 ? 1 : 0.5,
                        child: Material(
                          color: AppTokens.green,
                          shape: const StadiumBorder(),
                          child: InkWell(
                            key: const Key('shop-write-expense'),
                            customBorder: const StadiumBorder(),
                            onTap: canWrite && listId != null && boughtTotal > 0
                                ? () => _writeExpense(listId)
                                : null,
                            child: SizedBox(
                              height: BazaarScreen.bottomHeight,
                              child: Row(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  const Icon(
                                    Icons.credit_card,
                                    color: AppTokens.white,
                                    size: 28,
                                  ),
                                  const SizedBox(width: 10),
                                  Flexible(
                                    child: Text(
                                      l10n.shop_writeExpense(taka(boughtTotal)),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                        fontSize: 20,
                                        fontWeight: FontWeight.w700,
                                        color: AppTokens.white,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 16),
              child: Text(
                l10n.shop_hint,
                textAlign: TextAlign.center,
                style: const TextStyle(fontSize: 14, color: AppTokens.muted),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ItemRow extends StatelessWidget {
  const _ItemRow({
    super.key,
    required this.item,
    required this.adder,
    required this.subtitle,
    required this.price,
    required this.onToggle,
    required this.onRemove,
    required this.removeLabel,
    required this.checkedLabel,
    required this.uncheckedLabel,
  });

  final ShoppingItem item;
  final String adder;
  final String subtitle;
  final String? price;
  final VoidCallback onToggle;
  final VoidCallback onRemove;
  final String removeLabel;
  final String checkedLabel;
  final String uncheckedLabel;

  @override
  Widget build(BuildContext context) {
    final checked = item.checked;
    final qty = item.qtyText;
    final title =
        qty == null || qty.isEmpty ? item.name : '${item.name} · $qty';
    final initial = adder.isEmpty ? '?' : adder.characters.first;
    final colors = AppTokens.avatars[
        (adder.isEmpty ? 0 : adder.codeUnitAt(0)) % AppTokens.avatars.length];
    return Container(
      constraints: const BoxConstraints(minHeight: BazaarScreen.rowHeight),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
      decoration: BoxDecoration(
        color: AppTokens.white,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: AppTokens.border),
      ),
      child: Row(
        children: [
          Semantics(
            button: true,
            checked: checked,
            label: checked ? checkedLabel : uncheckedLabel,
            excludeSemantics: true,
            onTap: onToggle,
            child: InkWell(
              key: Key('shop-check-${item.id}'),
              onTap: onToggle,
              borderRadius: BorderRadius.circular(14),
              child: Container(
                width: BazaarScreen.checkSize + 8,
                height: BazaarScreen.checkSize + 8,
                alignment: Alignment.center,
                child: Container(
                  width: BazaarScreen.checkSize,
                  height: BazaarScreen.checkSize,
                  decoration: BoxDecoration(
                    color: checked ? AppTokens.green : AppTokens.white,
                    borderRadius: BorderRadius.circular(12),
                    border: checked
                        ? null
                        : Border.all(color: AppTokens.green, width: 3),
                  ),
                  child: checked
                      ? const Icon(
                          Icons.check,
                          color: AppTokens.white,
                          size: 28,
                        )
                      : null,
                ),
              ),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                    color: AppTokens.ink,
                    decoration: checked ? TextDecoration.lineThrough : null,
                  ),
                ),
                Text(
                  subtitle,
                  style: const TextStyle(fontSize: 14, color: AppTokens.muted),
                ),
              ],
            ),
          ),
          if (price != null)
            Padding(
              padding: const EdgeInsets.only(left: 8),
              child: Text(
                price!,
                style: const TextStyle(
                  fontSize: 17,
                  fontWeight: FontWeight.w700,
                  color: AppTokens.ink,
                ),
              ),
            ),
          const SizedBox(width: 8),
          ExcludeSemantics(
            child: CircleAvatar(
              radius: 16,
              backgroundColor: colors.bg,
              child: Text(
                initial,
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w700,
                  color: colors.fg,
                ),
              ),
            ),
          ),
          Semantics(
            button: true,
            label: removeLabel,
            excludeSemantics: true,
            onTap: onRemove,
            child: IconButton(
              key: Key('shop-remove-${item.id}'),
              onPressed: onRemove,
              icon: const Icon(Icons.close, color: AppTokens.muted),
              constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
            ),
          ),
        ],
      ),
    );
  }
}
