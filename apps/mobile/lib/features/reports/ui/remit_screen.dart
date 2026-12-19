import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../app/redirects.dart';
import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money.dart';
import '../../../core/money/money_format.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/theme/tokens.dart';
import '../../../ui/app_header.dart';
import '../../accounts/state/account_providers.dart';
import '../../call/ui/call_picker_sheet.dart';
import '../../family/state/family_providers.dart';
import '../../home/state/home_providers.dart';
import '../data/remittance_repository.dart';
import '../state/report_providers.dart';
import '../widgets/bar_list.dart';

/// E6: the family member abroad sees what was sent, where it was spent and the account balances.
/// Summaries only: no single entry and no add affordance (FR-FAM-05, FR-REP-05, BR-13).
/// Board: Remit.dc.html. Route `/remit`.
class RemitScreen extends ConsumerWidget {
  const RemitScreen({super.key});

  static const double buttonHeight = 64;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final style = ref.watch(numeralStyleProvider);
    String taka(int paisa) => formatMoney(Money(paisa), style: style);
    String digits(String s) =>
        style == NumeralStyle.bangla ? toBanglaDigits(s) : s;

    final month = ref.watch(homeMonthProvider);
    final months = ref.watch(remitMonthsProvider).valueOrNull ?? const [];
    final data = ref.watch(reportSummaryProvider).valueOrNull;
    final accounts = ref.watch(accountsProvider).valueOrNull ?? const [];
    final me = ref.watch(myUserIdProvider).valueOrNull;
    final myName = (ref.watch(membersProvider).valueOrNull ?? const [])
        .where((m) => m.userId == me)
        .map((m) => m.name)
        .followedBy(const ['']).first;

    final current = months.where((m) => m.month == month).firstOrNull ??
        RemitMonth(month, 0, 0);
    final percent = current.remittancePaisa <= 0
        ? 0
        : (current.expensePaisa * 100 / current.remittancePaisa).round();
    final categories = data?.byCategory ?? const [];

    return Scaffold(
      backgroundColor: AppTokens.bg,
      body: SafeArea(
        child: Column(
          children: [
            AppHeader(
              title: l10n.remit_title,
              actions: [
                Container(
                  margin: const EdgeInsets.only(right: 12),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 6,
                  ),
                  decoration: BoxDecoration(
                    color: AppTokens.greenTint,
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Text(
                    l10n.remit_viewerBadge,
                    style: const TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w700,
                      color: AppTokens.deepGreen,
                    ),
                  ),
                ),
              ],
            ),
            Expanded(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(20, 4, 20, 12),
                children: [
                  if (myName.isNotEmpty)
                    Text(
                      myName,
                      style: const TextStyle(
                        fontSize: 14,
                        color: AppTokens.muted,
                      ),
                    ),
                  Container(
                    key: const Key('remit_banner'),
                    margin: const EdgeInsets.only(top: 6),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 14,
                      vertical: 10,
                    ),
                    decoration: BoxDecoration(
                      color: AppTokens.greenTint,
                      borderRadius: BorderRadius.circular(16),
                    ),
                    child: Row(
                      children: [
                        const Icon(
                          Icons.visibility_outlined,
                          color: AppTokens.deepGreen,
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            l10n.remit_banner,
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
                  const SizedBox(height: 12),
                  Container(
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      color: AppTokens.green,
                      borderRadius: BorderRadius.circular(24),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          l10n.remit_sentThisMonth,
                          style: const TextStyle(
                            fontSize: 14,
                            color: AppTokens.white,
                          ),
                        ),
                        Text(
                          taka(current.remittancePaisa),
                          style: const TextStyle(
                            fontSize: 38,
                            fontWeight: FontWeight.w700,
                            color: AppTokens.white,
                            height: 1.1,
                          ),
                        ),
                        const SizedBox(height: 8),
                        ClipRRect(
                          borderRadius: BorderRadius.circular(6),
                          child: LinearProgressIndicator(
                            value: (percent / 100).clamp(0.0, 1.0),
                            minHeight: 12,
                            backgroundColor: const Color(0x40FFFFFF),
                            valueColor: const AlwaysStoppedAnimation(
                              AppTokens.amber,
                            ),
                          ),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          l10n.remit_spentOf(
                            taka(current.expensePaisa),
                            digits('$percent'),
                          ),
                          style: const TextStyle(
                            fontSize: 15,
                            color: AppTokens.white,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 14),
                  Text(
                    l10n.remit_whereSpent,
                    style: const TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 8),
                  BarList(rows: categories, totalPaisa: current.expensePaisa),
                  const SizedBox(height: 6),
                  if (accounts.isNotEmpty)
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: 6,
                      ),
                      decoration: BoxDecoration(
                        color: AppTokens.white,
                        borderRadius: BorderRadius.circular(20),
                        border: Border.all(color: AppTokens.border),
                      ),
                      child: Column(
                        children: [
                          for (final a in accounts)
                            Padding(
                              padding: const EdgeInsets.symmetric(vertical: 8),
                              child: Row(
                                mainAxisAlignment:
                                    MainAxisAlignment.spaceBetween,
                                children: [
                                  Text(
                                    a.name,
                                    style: const TextStyle(fontSize: 16),
                                  ),
                                  Text(
                                    taka(a.shown(offline: false)),
                                    style: const TextStyle(
                                      fontSize: 16,
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                        ],
                      ),
                    ),
                  const SizedBox(height: 8),
                  Text(
                    l10n.remit_privateNote,
                    style: const TextStyle(
                      fontSize: 13,
                      color: AppTokens.muted,
                    ),
                  ),
                  if (months.isNotEmpty) ...[
                    const SizedBox(height: 14),
                    Text(
                      l10n.remit_months,
                      style: const TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 6),
                    for (final m in months.reversed)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 6),
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Text(
                              digits(m.month),
                              style: const TextStyle(
                                fontSize: 15,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            Flexible(
                              child: Text(
                                l10n.remit_monthRow(
                                  taka(m.remittancePaisa),
                                  taka(m.expensePaisa),
                                ),
                                style: const TextStyle(fontSize: 14),
                              ),
                            ),
                          ],
                        ),
                      ),
                  ],
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
              child: Row(
                children: [
                  Expanded(
                    child: SizedBox(
                      height: buttonHeight,
                      child: ElevatedButton.icon(
                        key: const Key('remit_buzz'),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: AppTokens.amber,
                          foregroundColor: AppTokens.ink,
                          shape: const StadiumBorder(),
                          textStyle: const TextStyle(
                            fontSize: 19,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        icon: const Icon(Icons.vibration, size: 28),
                        label: Text(l10n.remit_buzz),
                        onPressed: () => context.push(Routes.buzz),
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  SizedBox(
                    width: 72,
                    height: buttonHeight,
                    child: Semantics(
                      label: l10n.remit_videoCall,
                      button: true,
                      excludeSemantics: true,
                      child: ElevatedButton(
                        key: const Key('remit_video'),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: AppTokens.green,
                          foregroundColor: AppTokens.white,
                          padding: EdgeInsets.zero,
                          shape: const StadiumBorder(),
                        ),
                        onPressed: () => showCallPicker(context, ref),
                        child: const Icon(Icons.videocam, size: 30),
                      ),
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
}
