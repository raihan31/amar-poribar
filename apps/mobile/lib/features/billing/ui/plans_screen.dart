import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../app/redirects.dart';
import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money.dart';
import '../../../core/money/money_format.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/theme/tokens.dart';
import '../../../l10n/gen/app_localizations.dart';
import '../../../ui/app_header.dart';
import '../../../ui/big_button.dart';
import '../../family/state/family_providers.dart';
import '../data/billing_repository.dart';
import '../state/billing_providers.dart';
import 'quota_card.dart';

enum _Wait { idle, waiting, active, timeout, failed }

const _bkashPink = Color(0xFFE2136E);

/// E7: plans, payment by bKash / Nagad / card in the external browser, and the AI quota card.
/// We never see a PIN. Board: Plans.dc.html. Route `/plans`; the return deep link
/// `amarporibar://billing/return?paymentId=&status=` opens `/billing/return` which polls the
/// subscription until `active` (60 s at most). Only the Owner buys (FR-BILL-01..06).
class PlansScreen extends ConsumerStatefulWidget {
  const PlansScreen({super.key, this.returnPaymentId, this.returnStatus});

  /// Set when the screen was opened by the payment return link.
  final String? returnPaymentId;
  final String? returnStatus;

  @override
  ConsumerState<PlansScreen> createState() => _PlansScreenState();
}

class _PlansScreenState extends ConsumerState<PlansScreen> {
  String? _selected;
  String _interval = 'month';
  _Wait _wait = _Wait.idle;
  bool _busy = false;
  bool _disposed = false;

  @override
  void initState() {
    super.initState();
    if (widget.returnPaymentId != null) {
      final s = widget.returnStatus;
      if (s == 'failed' || s == 'cancelled' || s == 'canceled') {
        _wait = _Wait.failed;
      } else {
        _wait = _Wait.waiting;
        Future.microtask(_poll);
      }
    }
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  /// Asks the subscription every few seconds until it is active or the time is up.
  Future<void> _poll() async {
    final cfg = ref.read(billingPollConfigProvider);
    final repo = ref.read(billingRepositoryProvider);
    var waited = Duration.zero;
    while (!_disposed) {
      try {
        final sub = await repo.subscription();
        if (_disposed) return;
        if (sub.active && sub.planCode != 'free') {
          ref.invalidate(subscriptionProvider);
          setState(() => _wait = _Wait.active);
          return;
        }
      } catch (_) {
        // Offline for a moment: keep waiting until the time is up.
      }
      if (waited >= cfg.timeout) break;
      await Future<void>.delayed(cfg.interval);
      waited += cfg.interval;
    }
    if (!_disposed && mounted) setState(() => _wait = _Wait.timeout);
  }

  Future<void> _pay(String planCode, String provider) async {
    if (_busy) return;
    final l10n = context.l10n;
    final messenger = ScaffoldMessenger.of(context);
    setState(() => _busy = true);
    try {
      final c = await ref.read(billingRepositoryProvider).checkout(
            planCode: planCode,
            interval: _interval,
            provider: provider,
          );
      final opened = await ref.read(checkoutLauncherProvider)(
        Uri.parse(c.checkoutUrl),
      );
      if (!opened) {
        messenger.showSnackBar(SnackBar(content: Text(l10n.plan_openFailed)));
      }
    } catch (_) {
      messenger.showSnackBar(SnackBar(content: Text(l10n.plan_openFailed)));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _cancel() async {
    final l10n = context.l10n;
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        content: Text(l10n.plan_cancelAsk),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(c, false),
            child: Text(l10n.plan_cancelNo),
          ),
          TextButton(
            onPressed: () => Navigator.pop(c, true),
            child: Text(l10n.plan_cancelYes),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref.read(billingRepositoryProvider).cancel();
      ref.invalidate(subscriptionProvider);
      messenger.showSnackBar(SnackBar(content: Text(l10n.plan_cancelled)));
    } catch (_) {
      messenger.showSnackBar(SnackBar(content: Text(l10n.plan_loadFailed)));
    }
  }

  void _tellOwner() {
    final owner = (ref.read(membersProvider).valueOrNull ?? const [])
        .where((m) => m.role.name == 'owner')
        .firstOrNull;
    context.push(
      owner == null ? Routes.buzz : '${Routes.buzz}?to=${owner.userId}',
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final style = ref.watch(numeralStyleProvider);
    final isOwner = ref.watch(currentRoleProvider).name == 'owner';
    final plans = ref.watch(plansProvider);
    final sub = ref.watch(subscriptionProvider).valueOrNull;
    final current = sub?.planCode ?? 'free';
    final paid =
        sub != null && sub.planCode != 'free' && sub.status == 'active';

    final list = plans.valueOrNull ?? const <BillingPlan>[];
    final buyable = list.where((p) => p.code != current && p.code != 'free');
    final selected = buyable.where((p) => p.code == _selected).firstOrNull ??
        buyable.firstOrNull;
    final hasYear = selected?.priceYearlyPaisa != null;
    final interval = hasYear ? _interval : 'month';

    return Scaffold(
      backgroundColor: AppTokens.bg,
      body: SafeArea(
        child: Column(
          children: [
            AppHeader(
              title: l10n.plan_title,
              actions: [
                if (isOwner)
                  TextButton(
                    key: const Key('plan_invoices'),
                    onPressed: () => context.push(Routes.invoices),
                    child: Text(l10n.plan_invoices),
                  ),
              ],
            ),
            Expanded(
              child: ListView(
                padding: const EdgeInsets.only(bottom: 8),
                children: [
                  const QuotaCard(),
                  _statusBanner(l10n),
                  if (plans.hasError)
                    Padding(
                      padding: const EdgeInsets.all(20),
                      child: Text(
                        l10n.plan_loadFailed,
                        style: const TextStyle(fontSize: 16),
                      ),
                    ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(20, 10, 20, 0),
                    child: Column(
                      children: [
                        for (final p in list)
                          Padding(
                            padding: const EdgeInsets.only(bottom: 8),
                            child: _PlanCard(
                              plan: p,
                              l10n: l10n,
                              style: style,
                              isCurrent: p.code == current,
                              selected: isOwner &&
                                  p.code != current &&
                                  p.code == selected?.code,
                              interval: interval,
                              onTap: isOwner &&
                                      p.code != current &&
                                      p.code != 'free'
                                  ? () => setState(() {
                                        _selected = p.code;
                                        if (p.priceYearlyPaisa == null) {
                                          _interval = 'month';
                                        }
                                      })
                                  : null,
                            ),
                          ),
                      ],
                    ),
                  ),
                  if (isOwner && paid)
                    Align(
                      child: TextButton(
                        key: const Key('plan_cancel'),
                        onPressed: _cancel,
                        child: Text(l10n.plan_cancel),
                      ),
                    ),
                ],
              ),
            ),
            if (isOwner && selected != null)
              _buyBar(l10n, style, selected, hasYear, interval)
            else if (!isOwner)
              _memberBar(l10n),
          ],
        ),
      ),
    );
  }

  Widget _statusBanner(AppLocalizations l10n) {
    final (text, icon, bg, fg) = switch (_wait) {
      _Wait.idle => (null, null, null, null),
      _Wait.waiting => (
          l10n.plan_waiting,
          Icons.hourglass_top_rounded,
          AppTokens.amberTint,
          AppTokens.amberInk,
        ),
      _Wait.active => (
          l10n.plan_activated,
          Icons.check_circle_outline,
          AppTokens.greenTint,
          AppTokens.deepGreen,
        ),
      _Wait.timeout => (
          l10n.plan_timeout,
          Icons.hourglass_empty_rounded,
          AppTokens.amberTint,
          AppTokens.amberInk,
        ),
      _Wait.failed => (
          l10n.plan_failed,
          Icons.error_outline,
          AppTokens.dangerTint,
          AppTokens.dangerInk,
        ),
    };
    if (text == null) return const SizedBox.shrink();
    return Semantics(
      liveRegion: true,
      container: true,
      child: Container(
        key: const Key('plan_status'),
        margin: const EdgeInsets.fromLTRB(20, 10, 20, 0),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        decoration: BoxDecoration(
          color: bg,
          borderRadius: BorderRadius.circular(16),
        ),
        child: Row(
          children: [
            Icon(icon, color: fg, size: 26),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                text,
                style: TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w700,
                  color: fg,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buyBar(
    AppLocalizations l10n,
    NumeralStyle style,
    BillingPlan plan,
    bool hasYear,
    String interval,
  ) {
    String price(int paisa) => formatMoney(Money(paisa), style: style);
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (hasYear)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Row(
                children: [
                  for (final (value, label, paisa) in [
                    ('month', l10n.plan_monthly, plan.priceMonthlyPaisa),
                    ('year', l10n.plan_yearly, plan.priceYearlyPaisa!),
                  ])
                    Expanded(
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 4),
                        child: _IntervalChoice(
                          key: Key('plan_interval_$value'),
                          label: '$label ${price(paisa)}',
                          selected: interval == value,
                          onTap: () => setState(() => _interval = value),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          Container(
            width: double.infinity,
            margin: const EdgeInsets.only(bottom: 10),
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            decoration: BoxDecoration(
              color: AppTokens.greenTint,
              borderRadius: BorderRadius.circular(16),
            ),
            child: Row(
              children: [
                const Icon(Icons.shield_outlined, color: AppTokens.deepGreen),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    l10n.plan_noPin,
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w600,
                      color: AppTokens.deepGreen,
                    ),
                  ),
                ),
              ],
            ),
          ),
          Row(
            children: [
              Expanded(
                child: _PayButton(
                  key: const Key('plan_pay_bkash'),
                  label: l10n.plan_payBkash,
                  color: _bkashPink,
                  onTap: _busy ? null : () => _pay(plan.code, 'bkash'),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: _PayButton(
                  key: const Key('plan_pay_nagad'),
                  label: l10n.plan_payNagad,
                  color: AppTokens.ink,
                  onTap: _busy ? null : () => _pay(plan.code, 'nagad'),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          BigButton(
            key: const Key('plan_pay_card'),
            label: l10n.plan_payCard,
            style: BigButtonStyle.outline,
            height: 56,
            onPressed: _busy ? null : () => _pay(plan.code, 'card'),
          ),
        ],
      ),
    );
  }

  Widget _memberBar(AppLocalizations l10n) => Padding(
        padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              l10n.plan_tellOwnerHint,
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 16, color: AppTokens.muted),
            ),
            const SizedBox(height: 8),
            BigButton(
              key: const Key('plan_tell_owner'),
              label: l10n.plan_tellOwner,
              icon: Icons.vibration,
              style: BigButtonStyle.amber,
              onPressed: _tellOwner,
            ),
          ],
        ),
      );
}

class _PayButton extends StatelessWidget {
  const _PayButton({
    super.key,
    required this.label,
    required this.color,
    required this.onTap,
  });

  final String label;
  final Color color;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => Semantics(
        button: true,
        label: label,
        excludeSemantics: true,
        enabled: onTap != null,
        onTap: onTap,
        child: Material(
          color: onTap == null ? AppTokens.switchOff : color,
          borderRadius: BorderRadius.circular(32),
          child: InkWell(
            borderRadius: BorderRadius.circular(32),
            onTap: onTap,
            child: SizedBox(
              height: 64,
              child: Center(
                child: Text(
                  label,
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    color: AppTokens.white,
                    fontSize: 17,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
            ),
          ),
        ),
      );
}

class _IntervalChoice extends StatelessWidget {
  const _IntervalChoice({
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
        child: InkWell(
          borderRadius: BorderRadius.circular(16),
          onTap: onTap,
          child: Container(
            height: 52,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: selected ? AppTokens.greenTint : AppTokens.white,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(
                color: selected ? AppTokens.green : AppTokens.border,
                width: 2,
              ),
            ),
            child: Text(
              selected ? '✓ $label' : label,
              style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
            ),
          ),
        ),
      );
}

class _PlanCard extends StatelessWidget {
  const _PlanCard({
    required this.plan,
    required this.l10n,
    required this.style,
    required this.isCurrent,
    required this.selected,
    required this.interval,
    required this.onTap,
  });

  final BillingPlan plan;
  final AppLocalizations l10n;
  final NumeralStyle style;
  final bool isCurrent;
  final bool selected;
  final String interval;
  final VoidCallback? onTap;

  String _d(Object n) =>
      style == NumeralStyle.bangla ? toBanglaDigits('$n') : '$n';

  String get _name => switch (plan.code) {
        'free' => l10n.plan_free,
        'plus' => l10n.plan_plus,
        'probashi' => l10n.plan_probashi,
        _ => plan.name,
      };

  /// Icon + word rows from the plan's limits and features.
  List<(IconData, String)> get _rows {
    final has = plan.features.contains;
    final all = plan.historyMonths == null;
    if (plan.code == 'probashi' || (has('remit') && plan.code != 'free')) {
      return [
        (Icons.star_outline, l10n.plan_allPlus),
        (Icons.currency_exchange, l10n.plan_remit),
      ];
    }
    final members = plan.code == 'free'
        ? l10n.plan_membersFree(_d(plan.members))
        : l10n.plan_members(_d(plan.members));
    final ai = [
      l10n.plan_ai(_d(_grouped(plan.aiQuotaMonth))),
      if (has('receipt') || has('ask')) l10n.plan_aiExtras,
    ].join(', ');
    return [
      (
        Icons.groups_outlined,
        all ? '$members, ${l10n.plan_allHistory}' : members,
      ),
      (Icons.auto_awesome_outlined, ai),
      if (!all) (Icons.history, l10n.plan_history(_d(plan.historyMonths!))),
    ];
  }

  static String _grouped(int n) {
    final s = n.toString();
    if (s.length <= 3) return s;
    return '${s.substring(0, s.length - 3)},${s.substring(s.length - 3)}';
  }

  @override
  Widget build(BuildContext context) {
    final yearly = interval == 'year' && plan.priceYearlyPaisa != null;
    final paisa = yearly ? plan.priceYearlyPaisa! : plan.priceMonthlyPaisa;
    final border = isCurrent || selected ? AppTokens.green : AppTokens.border;
    final card = Container(
      key: Key('plan_card_${plan.code}'),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: AppTokens.white,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: border, width: 2),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Flexible(
                child: Text(
                  _name,
                  style: const TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              if (isCurrent)
                Semantics(
                  label: l10n.plan_currentWord,
                  excludeSemantics: true,
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 3,
                    ),
                    decoration: BoxDecoration(
                      color: AppTokens.greenTint,
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Text(
                      l10n.plan_current,
                      style: const TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w700,
                        color: AppTokens.deepGreen,
                      ),
                    ),
                  ),
                )
              else if (plan.code != 'free')
                Text.rich(
                  TextSpan(
                    text: formatMoney(Money(paisa), style: style),
                    style: const TextStyle(
                      fontSize: 20,
                      fontWeight: FontWeight.w700,
                    ),
                    children: [
                      TextSpan(
                        text:
                            ' ${yearly ? l10n.plan_perYear : l10n.plan_perMonth}',
                        style: const TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          ),
          const SizedBox(height: 4),
          for (final (icon, text) in _rows)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 2),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  ExcludeSemantics(
                    child: Icon(icon, size: 20, color: AppTokens.green),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      text,
                      style: const TextStyle(fontSize: 14, height: 1.5),
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
    if (onTap == null) return card;
    return Semantics(
      button: true,
      selected: selected,
      child: InkWell(
        borderRadius: BorderRadius.circular(20),
        onTap: onTap,
        child: card,
      ),
    );
  }
}
