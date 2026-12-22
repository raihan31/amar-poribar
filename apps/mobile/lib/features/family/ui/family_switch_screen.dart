import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../app/redirects.dart';
import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money_format.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/theme/tokens.dart';
import '../../../domain/models/api/me.dart';
import '../../../l10n/gen/app_localizations.dart';
import '../../../ui/big_button.dart';
import '../data/family_list_repository.dart';
import '../state/active_family.dart';
import '../state/family_providers.dart';

/// The invite token inside a pasted link (`https://…/join/abc`, `amarporibar://join/abc`) or a
/// bare token. Null when nothing usable is there.
String? inviteTokenFrom(String input) {
  final t = input.trim();
  if (t.isEmpty) return null;
  final m = RegExp(r'/join/([A-Za-z0-9_\-]+)').firstMatch(t);
  if (m != null) return m.group(1);
  if (RegExp(r'^[A-Za-z0-9_\-]{6,}$').hasMatch(t)) return t;
  return null;
}

/// F2: switch between the families of this person. Board: FamilySwitch.dc.html. Route
/// `/families` (FR-FAM-04).
class FamilySwitchScreen extends ConsumerStatefulWidget {
  const FamilySwitchScreen({super.key});

  @override
  ConsumerState<FamilySwitchScreen> createState() => _FamilySwitchScreenState();
}

class _FamilySwitchScreenState extends ConsumerState<FamilySwitchScreen> {
  bool _pasting = false;
  bool _bad = false;
  final _linkCtl = TextEditingController();

  @override
  void dispose() {
    _linkCtl.dispose();
    super.dispose();
  }

  Future<void> _select(FamilyInfo f, bool isActive) async {
    final messenger = ScaffoldMessenger.maybeOf(context);
    final router = GoRouter.maybeOf(context);
    final changed = context.l10n.fam_switch_changed;
    if (!isActive) {
      await ref.read(activeFamilyIdProvider.notifier).select(f.id);
      messenger?.showSnackBar(
        SnackBar(
          content: Text(changed, style: const TextStyle(fontSize: 18)),
          duration: const Duration(seconds: 2),
        ),
      );
    }
    router?.go(Routes.home);
  }

  void _go() {
    final token = inviteTokenFrom(_linkCtl.text);
    if (token == null) {
      setState(() => _bad = true);
      return;
    }
    GoRouter.maybeOf(context)?.push('/join/$token');
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final style = ref.watch(numeralStyleProvider);
    String digits(String v) =>
        style == NumeralStyle.bangla ? toBanglaDigits(v) : v;
    final families = ref.watch(familiesProvider);
    final active = ref.watch(activeFamilyProvider);
    final counts = ref.watch(familyCountsProvider).valueOrNull ?? const {};
    final n = families.length;
    final countWord = n == 2
        ? l10n.fam_switch_countTwo
        : l10n.fam_switch_countN(digits('$n'));

    return Scaffold(
      backgroundColor: AppTokens.bg,
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.symmetric(horizontal: 20),
          children: [
            const SizedBox(height: 24),
            Row(
              children: [
                IconButton(
                  tooltip: l10n.fam_switch_back,
                  iconSize: 28,
                  constraints: const BoxConstraints.tightFor(
                    width: 56,
                    height: 56,
                  ),
                  onPressed: () {
                    final r = GoRouter.maybeOf(context);
                    if (r != null && r.canPop()) {
                      r.pop();
                    } else {
                      r?.go(Routes.home);
                    }
                  },
                  icon: const Icon(Icons.arrow_back_ios_new),
                ),
                Expanded(
                  child: Semantics(
                    header: true,
                    child: Text(
                      l10n.fam_switch_title,
                      style: const TextStyle(
                        fontSize: 26,
                        fontWeight: FontWeight.w700,
                        color: AppTokens.ink,
                      ),
                    ),
                  ),
                ),
              ],
            ),
            Padding(
              padding: const EdgeInsets.only(left: 4, bottom: 14),
              child: Text(
                l10n.fam_switch_subtitle(countWord),
                style: const TextStyle(fontSize: 15, color: AppTokens.muted),
              ),
            ),
            for (final f in families)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: _FamilyCard(
                  family: f,
                  isActive: f.id == active?.id,
                  counts: counts[f.id],
                  digits: digits,
                  onTap: () => _select(f, f.id == active?.id),
                ),
              ),
            const SizedBox(height: 8),
            BigButton(
              key: const Key('fam_switch_new'),
              label: l10n.fam_switch_new,
              icon: Icons.add,
              style: BigButtonStyle.outline,
              height: 64,
              onPressed: () => GoRouter.maybeOf(context)
                  ?.push('${Routes.consent}?mode=create'),
            ),
            const SizedBox(height: 10),
            BigButton(
              key: const Key('fam_switch_join'),
              label: l10n.fam_switch_join,
              icon: Icons.link,
              style: BigButtonStyle.outline,
              height: 64,
              onPressed: () => setState(() => _pasting = !_pasting),
            ),
            if (_pasting) ...[
              const SizedBox(height: 12),
              TextField(
                key: const Key('fam_switch_link'),
                controller: _linkCtl,
                autofocus: true,
                keyboardType: TextInputType.url,
                style: const TextStyle(fontSize: 18),
                decoration: InputDecoration(
                  labelText: l10n.fam_switch_pasteLabel,
                  errorText: _bad ? l10n.fam_switch_pasteBad : null,
                  filled: true,
                  fillColor: AppTokens.white,
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(16),
                  ),
                ),
                onChanged: (_) {
                  if (_bad) setState(() => _bad = false);
                },
                onSubmitted: (_) => _go(),
              ),
              const SizedBox(height: 10),
              BigButton(
                key: const Key('fam_switch_go'),
                label: l10n.fam_switch_pasteGo,
                onPressed: _go,
              ),
            ],
            const SizedBox(height: 24),
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: AppTokens.greenTint,
                borderRadius: BorderRadius.circular(18),
              ),
              child: Text(
                l10n.fam_switch_note,
                style: const TextStyle(
                  fontSize: 15,
                  height: 1.45,
                  color: AppTokens.deepGreen,
                ),
              ),
            ),
            const SizedBox(height: 28),
          ],
        ),
      ),
    );
  }
}

String _roleWord(AppLocalizations l10n, String role) => switch (role) {
      'owner' => l10n.fam_join_roleOwner,
      'admin' => l10n.fam_join_roleAdmin,
      'viewer' => l10n.fam_join_roleViewer,
      _ => l10n.fam_join_roleMember,
    };

class _FamilyCard extends StatelessWidget {
  const _FamilyCard({
    required this.family,
    required this.isActive,
    required this.counts,
    required this.digits,
    required this.onTap,
  });

  final FamilyInfo family;
  final bool isActive;
  final FamilyCounts? counts;
  final String Function(String) digits;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final c = counts;
    final unread = c?.unreadChat ?? 0;
    final alerts = c?.alerts ?? 0;
    final members = c?.members ?? 0;
    return Semantics(
      button: true,
      selected: isActive,
      child: InkWell(
        key: Key('fam_card_${family.id}'),
        borderRadius: BorderRadius.circular(AppTokens.radiusCard),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: AppTokens.white,
            borderRadius: BorderRadius.circular(AppTokens.radiusCard),
            border: Border.all(
              color: isActive ? AppTokens.green : AppTokens.inputBorder,
              width: isActive ? 3 : 2,
            ),
          ),
          child: Row(
            children: [
              Container(
                width: 64,
                height: 64,
                decoration: BoxDecoration(
                  color: isActive ? AppTokens.green : const Color(0xFFE3D2F2),
                  borderRadius: BorderRadius.circular(20),
                ),
                child: Icon(
                  Icons.home_outlined,
                  size: 36,
                  color: isActive ? AppTokens.white : const Color(0xFF4A2670),
                ),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      family.name,
                      style: const TextStyle(
                        fontSize: 21,
                        fontWeight: FontWeight.w700,
                        color: AppTokens.ink,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Row(
                      children: [
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 3,
                          ),
                          decoration: BoxDecoration(
                            color: isActive
                                ? const Color(0xFFCDE8C8)
                                : const Color(0xFFF1E6D3),
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: Text(
                            _roleWord(l10n, family.role),
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w600,
                              color: isActive
                                  ? AppTokens.deepGreen
                                  : const Color(0xFF4A3C2C),
                            ),
                          ),
                        ),
                        if (members > 0) ...[
                          const SizedBox(width: 8),
                          Text(
                            l10n.fam_switch_members(digits('$members')),
                            style: const TextStyle(
                              fontSize: 14,
                              color: AppTokens.muted,
                            ),
                          ),
                        ],
                      ],
                    ),
                    if (isActive)
                      Padding(
                        padding: const EdgeInsets.only(top: 4),
                        child: Text(
                          '✓ ${l10n.fam_switch_open}',
                          style: const TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w700,
                            color: AppTokens.green,
                          ),
                        ),
                      ),
                  ],
                ),
              ),
              if (unread > 0 || alerts > 0)
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    if (unread > 0)
                      _Badge(
                        icon: Icons.chat_bubble_outline,
                        text: l10n.fam_switch_unread(digits('$unread')),
                        color: AppTokens.danger,
                      ),
                    if (alerts > 0)
                      _Badge(
                        icon: Icons.warning_amber_rounded,
                        text: l10n.fam_switch_alerts(digits('$alerts')),
                        color: AppTokens.amberInk,
                      ),
                  ],
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Badge extends StatelessWidget {
  const _Badge({required this.icon, required this.text, required this.color});
  final IconData icon;
  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 4),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 18, color: color),
            const SizedBox(width: 4),
            Text(
              text,
              style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w700,
                color: color,
              ),
            ),
          ],
        ),
      );
}
