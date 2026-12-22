import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money.dart';
import '../../../core/money/money_format.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/theme/tokens.dart';
import '../../../ui/big_button.dart';
import '../../../ui/empty_state.dart';
import '../../accounts/state/account_providers.dart';
import '../../home/state/home_providers.dart';
import '../data/recurring_repository.dart';
import '../state/recurring_providers.dart';
import 'recurring_edit_sheet.dart';

/// E3: monthly bills, this month's drafts with a big yes and no. Board: Recurring.dc.html.
/// Route `/recurring`.
class RecurringScreen extends ConsumerStatefulWidget {
  const RecurringScreen({super.key});

  @override
  ConsumerState<RecurringScreen> createState() => _RecurringScreenState();
}

class _RecurringScreenState extends ConsumerState<RecurringScreen> {
  /// Templates being answered: a second tap on the same card is ignored.
  final _busy = <String>{};
  List<RecurringTemplate>? _scheduledFor;

  String _num(NumeralStyle style, Object n) =>
      style == NumeralStyle.bangla ? toBanglaDigits('$n') : '$n';

  Future<void> _answer(RecurringDraft d, {required bool yes}) async {
    final id = d.template.id;
    if (!_busy.add(id)) return;
    final l10n = context.l10n;
    final messenger = ScaffoldMessenger.of(context);
    final repo = ref.read(recurringRepositoryProvider);
    try {
      if (yes) {
        final r = await repo.confirm(d);
        messenger.showSnackBar(
          SnackBar(
            content: Text(
              r == ConfirmOutcome.added ? l10n.rec_added : l10n.rec_alreadyDone,
            ),
          ),
        );
      } else {
        await repo.skip(d);
        messenger.showSnackBar(SnackBar(content: Text(l10n.rec_skipped)));
      }
      ref.read(recurringRefreshProvider.notifier).state++;
    } catch (_) {
      messenger.showSnackBar(SnackBar(content: Text(l10n.rec_actionFailed)));
    } finally {
      _busy.remove(id);
    }
  }

  Future<void> _edit([RecurringTemplate? t]) async {
    final input = await showRecurringEditSheet(context, existing: t);
    if (input == null || !mounted) return;
    final failed = context.l10n.rec_actionFailed;
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref.read(recurringRepositoryProvider).save(input, id: t?.id);
      ref.read(recurringRefreshProvider.notifier).state++;
    } catch (_) {
      messenger.showSnackBar(SnackBar(content: Text(failed)));
    }
  }

  void _syncReminders(List<RecurringTemplate> templates) {
    if (identical(_scheduledFor, templates)) return;
    _scheduledFor = templates;
    final l10n = context.l10n;
    final style = ref.read(numeralStyleProvider);
    syncRecurringReminders(
      ref,
      templates,
      text: (t) => (
        title: l10n.rec_localReminderTitle,
        body: l10n.rec_localReminderBody(
          t.name,
          formatMoney(Money(t.amountPaisa), style: style),
          _num(style, t.dayOfMonth),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final style = ref.watch(numeralStyleProvider);
    final templates =
        ref.watch(recurringTemplatesProvider).valueOrNull ?? const [];
    final drafts = ref.watch(recurringDraftsProvider).valueOrNull ?? const [];
    final accounts = ref.watch(accountsProvider).valueOrNull ?? const [];
    final names = ref.watch(categoryNamesProvider).valueOrNull ?? const {};
    final canEdit = ref.watch(canEditRecurringProvider);
    final canAnswer = ref.watch(canAnswerRecurringProvider);
    final scheme = Theme.of(context).colorScheme;
    final dark = Theme.of(context).brightness == Brightness.dark;
    final today = dhakaToday(ref.watch(homeClockProvider)().toUtc());

    if (templates.isNotEmpty) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _syncReminders(templates);
      });
    }

    Widget draftCard(RecurringDraft d) {
      final t = d.template;
      final acct = accounts.where((a) => a.id == t.accountId).firstOrNull;
      final when = d.dueOn == today
          ? l10n.rec_draftWhen(_num(style, d.day))
          : l10n.rec_draftWhenOther(_num(style, d.day));
      return Container(
        key: ValueKey('rec-draft-${t.id}'),
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: scheme.surface,
          borderRadius: BorderRadius.circular(24),
          border: Border.all(color: AppTokens.amber, width: 2),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(
                  Icons.notifications_none,
                  size: 20,
                  color: dark ? AppTokens.amber : const Color(0xFF6B3F00),
                ),
                const SizedBox(width: 6),
                Text(
                  l10n.rec_draftTitle,
                  style: TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                    color: dark ? AppTokens.amber : const Color(0xFF6B3F00),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 6),
            Text(
              l10n.rec_draftQuestion(
                t.name,
                formatMoney(Money(t.amountPaisa), style: style),
              ),
              style: const TextStyle(
                fontSize: 22,
                fontWeight: FontWeight.w700,
                height: 1.3,
              ),
            ),
            Text(
              acct == null
                  ? when
                  : '$when · ${l10n.rec_fromAccount(acct.name)}',
              style: TextStyle(fontSize: 15, color: scheme.onSurfaceVariant),
            ),
            if (canAnswer) ...[
              const SizedBox(height: 12),
              Row(
                children: [
                  SizedBox(
                    width: 84,
                    height: 64,
                    child: OutlinedButton(
                      key: ValueKey('rec-no-${t.id}'),
                      onPressed: () => _answer(d, yes: false),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: AppTokens.danger,
                        side: const BorderSide(
                          color: AppTokens.danger,
                          width: 3,
                        ),
                        shape: const StadiumBorder(),
                        padding: EdgeInsets.zero,
                      ),
                      child: Text(
                        l10n.rec_no,
                        style: const TextStyle(
                          fontSize: 17,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: SizedBox(
                      height: 64,
                      child: FilledButton.icon(
                        key: ValueKey('rec-yes-${t.id}'),
                        onPressed: () => _answer(d, yes: true),
                        style: FilledButton.styleFrom(
                          backgroundColor: AppTokens.green,
                          foregroundColor: AppTokens.white,
                          shape: const StadiumBorder(),
                        ),
                        icon: const Icon(Icons.check, size: 28),
                        label: Text(
                          l10n.rec_yes,
                          style: const TextStyle(
                            fontSize: 21,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ],
          ],
        ),
      );
    }

    Widget row(RecurringTemplate t) {
      final remind = t.remindDaysBefore == 0
          ? l10n.rec_remindSameDay
          : l10n.rec_remind(_num(style, t.remindDaysBefore));
      return InkWell(
        key: ValueKey('rec-${t.id}'),
        borderRadius: BorderRadius.circular(20),
        onTap: canEdit ? () => _edit(t) : null,
        child: Container(
          constraints: const BoxConstraints(minHeight: 72),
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
                  color: dark
                      ? scheme.surfaceContainerHighest
                      : AppTokens.greenTint,
                  borderRadius: BorderRadius.circular(16),
                ),
                child: Icon(
                  names[t.categoryId] == null ? Icons.event_repeat : Icons.sell,
                  size: 26,
                  color: AppTokens.green,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      t.name,
                      style: TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.w700,
                        decoration:
                            t.active ? null : TextDecoration.lineThrough,
                      ),
                    ),
                    Text(
                      l10n.rec_everyMonthOn(_num(style, t.dayOfMonth)),
                      style: TextStyle(
                        fontSize: 13,
                        color: scheme.onSurfaceVariant,
                      ),
                    ),
                    Container(
                      margin: const EdgeInsets.only(top: 4),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 2,
                      ),
                      decoration: BoxDecoration(
                        color: dark
                            ? scheme.surfaceContainerHighest
                            : const Color(0xFFE6F2E3),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Icon(
                            Icons.notifications_none,
                            size: 16,
                            color: AppTokens.green,
                          ),
                          const SizedBox(width: 4),
                          Text(
                            remind,
                            style: const TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              Text(
                formatMoney(Money(t.amountPaisa), style: style),
                style: const TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ),
        ),
      );
    }

    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 12, 12, 0),
              child: Row(
                children: [
                  SizedBox(
                    width: 56,
                    height: 56,
                    child: IconButton(
                      tooltip:
                          MaterialLocalizations.of(context).backButtonTooltip,
                      icon: const Icon(Icons.chevron_left, size: 32),
                      onPressed: () =>
                          context.canPop() ? context.pop() : context.go('/'),
                    ),
                  ),
                  Text(
                    l10n.rec_title,
                    style: const TextStyle(
                      fontSize: 26,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
              ),
            ),
            Expanded(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(20, 8, 20, 12),
                children: [
                  for (final d in drafts) draftCard(d),
                  const SizedBox(height: 4),
                  Text(
                    l10n.rec_all,
                    style: const TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 8),
                  if (templates.isEmpty)
                    SizedBox(
                      height: 220,
                      child: EmptyState(
                        icon: Icons.event_repeat,
                        message: l10n.rec_empty,
                        speakHint: false,
                      ),
                    ),
                  for (final t in templates) ...[
                    row(t),
                    const SizedBox(height: 8),
                  ],
                ],
              ),
            ),
            if (canEdit)
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
                child: BigButton(
                  label: l10n.rec_add,
                  icon: Icons.add,
                  height: 64,
                  onPressed: _edit,
                ),
              ),
          ],
        ),
      ),
    );
  }
}
