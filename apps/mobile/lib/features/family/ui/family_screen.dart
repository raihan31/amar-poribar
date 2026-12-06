import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../app/redirects.dart';
import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money_format.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../data/api/api_exception.dart';
import '../../../domain/models/member.dart';
import '../../../domain/models/role.dart';
import '../../../ui/big_button.dart';
import '../../chat/state/chat_providers.dart';
import '../state/family_providers.dart';
import '../state/family_tab_providers.dart';
import '../widgets/member_row.dart';
import 'invite_sheet.dart';
import 'role_sheet.dart';
import 'transfer_ownership_sheet.dart';

/// B4 পরিবার tab (FR-FAM-02, -03, -07, FR-PRES-01, FR-NAV-01): every member with presence,
/// role, and buzz / talk (video for a viewer) buttons; pending invites; invite by number or
/// link. Owner/Admin open the role sheet by tapping a name. Route `/family` (tab 4; the shell
/// draws `AppBottomTabs`). Board: Members.dc.html.
class FamilyScreen extends ConsumerStatefulWidget {
  const FamilyScreen({super.key});

  @override
  ConsumerState<FamilyScreen> createState() => _FamilyScreenState();
}

class _FamilyScreenState extends ConsumerState<FamilyScreen> {
  @override
  void initState() {
    super.initState();
    Future.microtask(_refresh);
  }

  Future<void> _refresh() async {
    try {
      final family = await ref.read(currentFamilyProvider.future);
      await ref.read(familyRepositoryProvider).refresh(family.id);
    } catch (_) {
      // Offline: the cached members stay on screen.
    }
  }

  Future<String?> _familyId() async {
    try {
      return (await ref.read(currentFamilyProvider.future)).id;
    } catch (_) {
      return null;
    }
  }

  void _say(String text) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(text)));
  }

  /// Runs [action]; `plan_member_limit` opens the plans screen (FR-FAM-10), other errors say so.
  Future<bool> _guard(Future<void> Function() action) async {
    final failed = context.l10n.fam_tab_failed;
    try {
      await action();
      return true;
    } on ApiException catch (e) {
      if (!mounted) return false;
      if (e.code == 'plan_member_limit') {
        unawaited(context.push(Routes.plans));
      } else {
        _say(failed);
      }
    } catch (_) {
      _say(failed);
    }
    return false;
  }

  void _buzz(Member m) => context.push(
        Uri(path: Routes.buzz, queryParameters: {'to': m.userId}).toString(),
      );

  Future<void> _talk(Member m) async {
    await _guard(() async {
      final id = await ref.read(chatRepositoryProvider).openDirect(m.userId);
      if (!mounted) return;
      unawaited(
        context.push(Routes.conversation.replaceFirst(':conversationId', id)),
      );
    });
  }

  /// Calls (T-MOB-70) replace this with `callRepository.start`; until then the same call picker
  /// link Home uses.
  void _video(Member m) => context.push(
        Uri(path: '/call/new', queryParameters: {'to': m.userId}).toString(),
      );

  Future<void> _invitePhone(FamilyRole myRole) async {
    final l10n = context.l10n;
    final input = await showInviteSheet(
      context,
      roles: assignableRoles(myRole),
    );
    if (input == null || !mounted) return;
    final familyId = await _familyId();
    if (familyId == null) return _say(l10n.fam_tab_failed);
    final ok = await _guard(
      () => ref
          .read(memberAdminRepositoryProvider)
          .invitePhone(familyId, input.phone, input.role),
    );
    if (!ok) return;
    ref.invalidate(pendingInvitesProvider);
    _say(l10n.fam_invite_sent);
  }

  Future<void> _inviteLink() async {
    final l10n = context.l10n;
    final familyId = await _familyId();
    if (familyId == null) return _say(l10n.fam_tab_failed);
    await _guard(() async {
      final link = await ref
          .read(memberAdminRepositoryProvider)
          .inviteLink(familyId, FamilyRole.member);
      ref.invalidate(pendingInvitesProvider);
      await ref.read(shareTextProvider)(l10n.fam_tab_shareText(link));
    });
  }

  Future<void> _manage(Member m, FamilyRole myRole, List<Member> all) async {
    final l10n = context.l10n;
    final choice = await showRoleSheet(context, member: m, myRole: myRole);
    if (choice == null || !mounted) return;
    final familyId = await _familyId();
    if (familyId == null || !mounted) return _say(l10n.fam_tab_failed);
    final repo = ref.read(memberAdminRepositoryProvider);
    switch (choice) {
      case ChangeRoleChoice(:final role):
        if (await _guard(() => repo.changeRole(familyId, m.userId, role))) {
          _say(l10n.fam_role_saved);
        }
      case RemoveMemberChoice():
        if (!await confirmRemoveMember(context, m)) return;
        if (await _guard(() => repo.remove(familyId, m.userId))) {
          _say(l10n.fam_role_removed);
        }
      case TransferChoice():
        final to = await showTransferOwnershipSheet(
          context,
          admins: [
            for (final x in all)
              if (x.role == FamilyRole.admin) x,
          ],
          initialUserId: m.userId,
        );
        if (to == null) return;
        if (await _guard(() => repo.transferOwnership(familyId, to))) {
          _say(l10n.fam_transfer_done);
        }
    }
    await _refresh();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final pal = FamilyPalette.of(context);
    final scheme = Theme.of(context).colorScheme;
    final style = ref.watch(numeralStyleProvider);
    String digits(int n) =>
        style == NumeralStyle.bangla ? toBanglaDigits('$n') : '$n';

    final familyName = ref.watch(currentFamilyProvider).valueOrNull?.name ?? '';
    final me = ref.watch(myUserIdProvider).valueOrNull;
    final myRole = ref.watch(currentRoleProvider);
    final invites = ref.watch(pendingInvitesProvider).valueOrNull ?? const [];
    final now = ref.watch(inviteClockProvider)();
    final members = [
      ...?ref.watch(membersProvider).valueOrNull,
    ]..sort((a, b) {
        if (a.userId == me) return -1;
        if (b.userId == me) return 1;
        return b.role.rank.compareTo(a.role.rank);
      });
    final canInvite = myRole.canManageMembers;

    return Scaffold(
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 24, 20, 0),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          familyName,
                          style: TextStyle(
                            fontSize: 26,
                            fontWeight: FontWeight.w700,
                            color: pal.title,
                          ),
                        ),
                        Text(
                          // Pending invites count: they are on the list too (board: 4 + 1 = ৫).
                          l10n.fam_tab_subtitle(
                            digits(members.length + invites.length),
                          ),
                          style: TextStyle(
                            fontSize: 14,
                            color: scheme.onSurfaceVariant,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 8),
                  Semantics(
                    button: true,
                    label: l10n.home_settings,
                    excludeSemantics: true,
                    onTap: () => context.push(Routes.settings),
                    child: Material(
                      color: pal.card,
                      shape: const CircleBorder(),
                      child: InkWell(
                        key: const ValueKey('fam-settings'),
                        customBorder: const CircleBorder(),
                        onTap: () => context.push(Routes.settings),
                        child: SizedBox(
                          width: 56,
                          height: 56,
                          child: Icon(
                            Icons.settings_outlined,
                            size: 28,
                            color: scheme.onSurface,
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
            Expanded(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(20, 12, 20, 12),
                children: [
                  for (final m in members) ...[
                    MemberRow(
                      member: m,
                      isMe: m.userId == me,
                      onManage: m.userId != me && myRole.canManageMember(m.role)
                          ? () => unawaited(_manage(m, myRole, members))
                          : null,
                      onBuzz: () => _buzz(m),
                      onTalk: () => unawaited(_talk(m)),
                      onVideo: () => _video(m),
                    ),
                    const SizedBox(height: 8),
                  ],
                  for (final inv in invites) ...[
                    PendingInviteRow(
                      key: ValueKey('fam-invite-${inv.id}'),
                      title: inv.phone ?? roleWord(l10n, inv.role),
                      status: l10n.fam_tab_pending(digits(inv.daysLeft(now))),
                    ),
                    const SizedBox(height: 8),
                  ],
                ],
              ),
            ),
            if (canInvite)
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    BigButton(
                      label: l10n.fam_tab_invitePhone,
                      height: 64,
                      onPressed: () => unawaited(_invitePhone(myRole)),
                    ),
                    const SizedBox(height: 8),
                    BigButton(
                      label: l10n.fam_tab_inviteLink,
                      style: BigButtonStyle.outline,
                      height: 56,
                      onPressed: () => unawaited(_inviteLink()),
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
