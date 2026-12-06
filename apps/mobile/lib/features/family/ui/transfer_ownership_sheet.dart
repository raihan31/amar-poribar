import 'package:flutter/material.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/theme/tokens.dart';
import '../../../domain/models/member.dart';
import '../../../ui/big_button.dart';
import '../../../ui/member_avatar.dart';
import '../widgets/member_row.dart';

/// Ownership transfer (FR-FAM-07): the Owner picks one of the [admins]; it takes effect at once
/// and the old Owner becomes an Admin. Pops with the chosen user id.
Future<String?> showTransferOwnershipSheet(
  BuildContext context, {
  required List<Member> admins,
  String? initialUserId,
}) =>
    showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => TransferOwnershipSheet(
        admins: admins,
        initialUserId: initialUserId,
      ),
    );

class TransferOwnershipSheet extends StatefulWidget {
  const TransferOwnershipSheet({
    super.key,
    required this.admins,
    this.initialUserId,
  });

  final List<Member> admins;
  final String? initialUserId;

  @override
  State<TransferOwnershipSheet> createState() => _TransferOwnershipSheetState();
}

class _TransferOwnershipSheetState extends State<TransferOwnershipSheet> {
  late String? _picked =
      widget.admins.any((m) => m.userId == widget.initialUserId)
          ? widget.initialUserId
          : (widget.admins.length == 1 ? widget.admins.single.userId : null);

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final pal = FamilyPalette.of(context);
    final scheme = Theme.of(context).colorScheme;
    final picked = widget.admins.where((m) => m.userId == _picked).firstOrNull;
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 16),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              l10n.fam_transfer_title,
              style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 6),
            Text(
              widget.admins.isEmpty
                  ? l10n.fam_transfer_noAdmin
                  : l10n.fam_transfer_body,
              style: TextStyle(fontSize: 16, color: scheme.onSurfaceVariant),
            ),
            const SizedBox(height: 12),
            for (final m in widget.admins) ...[
              Material(
                color: m.userId == _picked ? AppTokens.greenTint : pal.card,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(16),
                  side: BorderSide(
                    color: m.userId == _picked ? AppTokens.green : pal.border,
                    width: m.userId == _picked ? 2 : 1,
                  ),
                ),
                child: InkWell(
                  key: ValueKey('fam-transfer-${m.userId}'),
                  customBorder: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(16),
                  ),
                  onTap: () => setState(() => _picked = m.userId),
                  child: Padding(
                    padding: const EdgeInsets.all(8),
                    child: Row(
                      children: [
                        MemberAvatar(m: m, size: 40),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Text(
                            m.name,
                            style: TextStyle(
                              fontSize: 18,
                              fontWeight: FontWeight.w600,
                              color: m.userId == _picked
                                  ? AppTokens.deepGreen
                                  : null,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 8),
            ],
            if (picked != null)
              BigButton(
                label: l10n.fam_transfer_confirm(picked.name),
                onPressed: () => Navigator.pop(context, picked.userId),
              ),
          ],
        ),
      ),
    );
  }
}
