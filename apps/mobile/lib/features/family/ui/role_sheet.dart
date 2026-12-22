import 'package:flutter/material.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/theme/tokens.dart';
import '../../../domain/models/member.dart';
import '../../../domain/models/role.dart';
import '../../../ui/big_button.dart';
import '../widgets/member_row.dart';

/// What the person chose in the role sheet.
sealed class RoleSheetChoice {
  const RoleSheetChoice();
}

/// Give [role] to the member (`PATCH /members/:userId`).
class ChangeRoleChoice extends RoleSheetChoice {
  const ChangeRoleChoice(this.role);
  final FamilyRole role;
}

/// Remove the member (asks again before `DELETE /members/:userId`).
class RemoveMemberChoice extends RoleSheetChoice {
  const RemoveMemberChoice();
}

/// Open the ownership transfer sheet with this member picked (Owner, Admin target).
class TransferChoice extends RoleSheetChoice {
  const TransferChoice();
}

/// The roles [actor] may give, in the order the sheet lists them.
List<FamilyRole> assignableRoles(FamilyRole actor) => [
      for (final r in const [
        FamilyRole.admin,
        FamilyRole.member,
        FamilyRole.viewer,
      ])
        if (actor.canAssignRole(r)) r,
    ];

/// Change a member's role or remove them (FR-FAM-03). Opened only when
/// `myRole.canManageMember(member.role)` (Owner/Admin).
Future<RoleSheetChoice?> showRoleSheet(
  BuildContext context, {
  required Member member,
  required FamilyRole myRole,
}) =>
    showModalBottomSheet<RoleSheetChoice>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => RoleSheet(member: member, myRole: myRole),
    );

class RoleSheet extends StatelessWidget {
  const RoleSheet({super.key, required this.member, required this.myRole});

  final Member member;
  final FamilyRole myRole;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final pal = FamilyPalette.of(context);
    final canTransfer =
        myRole == FamilyRole.owner && member.role == FamilyRole.admin;
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 16),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              l10n.fam_role_title(member.name),
              style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 12),
            for (final r in assignableRoles(myRole)) ...[
              Material(
                color: r == member.role ? AppTokens.greenTint : pal.card,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(16),
                  side: BorderSide(
                    color: r == member.role ? AppTokens.green : pal.border,
                    width: r == member.role ? 2 : 1,
                  ),
                ),
                child: InkWell(
                  key: ValueKey('fam-role-${r.name}'),
                  customBorder: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(16),
                  ),
                  onTap: () => Navigator.pop(
                    context,
                    r == member.role ? null : ChangeRoleChoice(r),
                  ),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 56),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text(
                              roleWord(l10n, r),
                              style: TextStyle(
                                fontSize: 18,
                                fontWeight: FontWeight.w600,
                                color: r == member.role
                                    ? AppTokens.deepGreen
                                    : null,
                              ),
                            ),
                          ),
                          if (r == member.role)
                            const Icon(
                              Icons.check_circle,
                              color: AppTokens.green,
                            ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 8),
            ],
            if (canTransfer) ...[
              BigButton(
                label: l10n.fam_role_transfer,
                style: BigButtonStyle.outline,
                height: 56,
                onPressed: () => Navigator.pop(context, const TransferChoice()),
              ),
              const SizedBox(height: 8),
            ],
            BigButton(
              label: l10n.fam_role_remove,
              style: BigButtonStyle.danger,
              height: 56,
              onPressed: () =>
                  Navigator.pop(context, const RemoveMemberChoice()),
            ),
          ],
        ),
      ),
    );
  }
}

/// "{name}কে পরিবার থেকে সরিয়ে দেবেন?" with big yes/no. True when confirmed.
Future<bool> confirmRemoveMember(BuildContext context, Member member) async {
  final l10n = context.l10n;
  final ok = await showDialog<bool>(
    context: context,
    builder: (d) => AlertDialog(
      content: Text(
        l10n.fam_role_removeConfirm(member.name),
        style: const TextStyle(fontSize: 18),
      ),
      actionsAlignment: MainAxisAlignment.spaceBetween,
      actions: [
        TextButton(
          style: TextButton.styleFrom(minimumSize: const Size(56, 48)),
          onPressed: () => Navigator.pop(d, false),
          child:
              Text(l10n.fam_role_cancel, style: const TextStyle(fontSize: 17)),
        ),
        FilledButton(
          style: FilledButton.styleFrom(
            backgroundColor: AppTokens.danger,
            minimumSize: const Size(56, 48),
          ),
          onPressed: () => Navigator.pop(d, true),
          child: Text(
            l10n.fam_role_removeYes,
            style: const TextStyle(fontSize: 17),
          ),
        ),
      ],
    ),
  );
  return ok ?? false;
}
