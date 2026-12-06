import 'package:flutter/material.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money_format.dart';
import '../../../core/theme/tokens.dart';
import '../../../domain/models/role.dart';
import '../../../ui/big_button.dart';
import '../widgets/member_row.dart';

/// What the invite sheet returns: the number (ASCII digits) and the role to give.
class PhoneInvite {
  const PhoneInvite(this.phone, this.role);
  final String phone;
  final FamilyRole role;
}

/// A Bangladeshi mobile number in ASCII digits (`01XXXXXXXXX`, optionally with 88/+88), or
/// null. Bangla digits, spaces and dashes are accepted.
String? normalizeInvitePhone(String raw) {
  final digits = toLatinDigits(raw).replaceAll(RegExp(r'[^0-9]'), '');
  final m = RegExp(r'^(?:88)?(01[3-9]\d{8})$').firstMatch(digits);
  return m?.group(1);
}

/// "নম্বর দিয়ে ডাকুন" (FR-FAM-02): phone field and the role, then "আমন্ত্রণ পাঠান".
/// [roles] are the roles I may assign (`FamilyRole.canAssignRole`).
Future<PhoneInvite?> showInviteSheet(
  BuildContext context, {
  required List<FamilyRole> roles,
}) =>
    showModalBottomSheet<PhoneInvite>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => InviteSheet(roles: roles),
    );

class InviteSheet extends StatefulWidget {
  const InviteSheet({super.key, required this.roles});

  final List<FamilyRole> roles;

  @override
  State<InviteSheet> createState() => _InviteSheetState();
}

class _InviteSheetState extends State<InviteSheet> {
  final _phone = TextEditingController();
  late FamilyRole _role = widget.roles.contains(FamilyRole.member)
      ? FamilyRole.member
      : widget.roles.first;
  bool _showError = false;

  @override
  void dispose() {
    _phone.dispose();
    super.dispose();
  }

  void _send() {
    final phone = normalizeInvitePhone(_phone.text);
    if (phone == null) {
      setState(() => _showError = true);
      return;
    }
    Navigator.pop(context, PhoneInvite(phone, _role));
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: EdgeInsets.fromLTRB(
        20,
        16,
        20,
        16 + MediaQuery.viewInsetsOf(context).bottom,
      ),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              l10n.fam_invite_title,
              style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 12),
            TextField(
              key: const ValueKey('fam-invite-phone'),
              controller: _phone,
              keyboardType: TextInputType.phone,
              autofocus: true,
              style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w600),
              decoration: InputDecoration(
                labelText: l10n.fam_invite_phoneLabel,
                errorText: _showError ? l10n.fam_invite_badPhone : null,
                border: const OutlineInputBorder(),
              ),
              onChanged: (_) {
                if (_showError) setState(() => _showError = false);
              },
              onSubmitted: (_) => _send(),
            ),
            const SizedBox(height: 16),
            Text(
              l10n.fam_invite_roleLabel,
              style: TextStyle(fontSize: 15, color: scheme.onSurfaceVariant),
            ),
            const SizedBox(height: 6),
            Wrap(
              spacing: 8,
              runSpacing: 4,
              children: [
                for (final r in widget.roles)
                  ChoiceChip(
                    label: Text(
                      roleWord(l10n, r),
                      style: const TextStyle(fontSize: 16),
                    ),
                    selected: _role == r,
                    onSelected: (_) => setState(() => _role = r),
                    materialTapTargetSize: MaterialTapTargetSize.padded,
                    visualDensity: VisualDensity.comfortable,
                    selectedColor: AppTokens.greenTint,
                  ),
              ],
            ),
            const SizedBox(height: 16),
            BigButton(label: l10n.fam_invite_send, onPressed: _send),
          ],
        ),
      ),
    );
  }
}
