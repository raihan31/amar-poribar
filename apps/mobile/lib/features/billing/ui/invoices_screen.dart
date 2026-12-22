import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money.dart';
import '../../../core/money/money_format.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/theme/tokens.dart';
import '../../../ui/app_header.dart';
import '../state/billing_providers.dart';

/// The bills of the plan (`GET …/subscription/invoices`). Route `/plans/invoices`.
class InvoicesScreen extends ConsumerWidget {
  const InvoicesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final style = ref.watch(numeralStyleProvider);
    final invoices = ref.watch(invoicesProvider);
    return Scaffold(
      backgroundColor: AppTokens.bg,
      body: SafeArea(
        child: Column(
          children: [
            AppHeader(title: l10n.plan_invoices),
            Expanded(
              child: invoices.when(
                loading: () => const Center(child: CircularProgressIndicator()),
                error: (_, __) => Padding(
                  padding: const EdgeInsets.all(20),
                  child: Text(
                    l10n.plan_loadFailed,
                    style: const TextStyle(fontSize: 16),
                  ),
                ),
                data: (list) => list.isEmpty
                    ? Padding(
                        padding: const EdgeInsets.all(20),
                        child: Text(
                          l10n.plan_invoicesEmpty,
                          style: const TextStyle(fontSize: 18),
                        ),
                      )
                    : ListView(
                        padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
                        children: [
                          for (final i in list)
                            Container(
                              margin: const EdgeInsets.only(bottom: 8),
                              padding: const EdgeInsets.all(14),
                              decoration: BoxDecoration(
                                color: AppTokens.white,
                                borderRadius: BorderRadius.circular(18),
                                border: Border.all(color: AppTokens.border),
                              ),
                              child: Row(
                                children: [
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          formatMoney(
                                            Money(i.amountPaisa),
                                            style: style,
                                          ),
                                          style: const TextStyle(
                                            fontSize: 18,
                                            fontWeight: FontWeight.w700,
                                          ),
                                        ),
                                        Text(
                                          i.issuedAt.length >= 10
                                              ? i.issuedAt.substring(0, 10)
                                              : i.issuedAt,
                                          style: const TextStyle(
                                            fontSize: 14,
                                            color: AppTokens.muted,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                  Text(
                                    switch (i.status) {
                                      'paid' => '✓ ${l10n.plan_invoicePaid}',
                                      'failed' => l10n.plan_invoiceFailed,
                                      _ => l10n.plan_invoicePending,
                                    },
                                    style: const TextStyle(
                                      fontSize: 15,
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                        ],
                      ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
