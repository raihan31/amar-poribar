import 'package:flutter/material.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/theme/dark_tokens.dart';
import '../../../core/theme/tokens.dart';
import '../../../domain/models/member.dart';
import '../../../domain/models/role.dart';
import '../../../l10n/gen/app_localizations.dart';
import '../../../ui/member_avatar.dart';

/// The role word of the B4 pill: "মালিক", "অ্যাডমিন", "সদস্য", "দর্শক" or "দর্শক · রিয়াদ".
String roleWord(AppLocalizations l10n, FamilyRole role, {String? place}) =>
    switch (role) {
      FamilyRole.owner => l10n.fam_join_roleOwner,
      FamilyRole.admin => l10n.fam_join_roleAdmin,
      FamilyRole.member => l10n.fam_join_roleMember,
      FamilyRole.viewer => place == null || place.isEmpty
          ? l10n.fam_join_roleViewer
          : l10n.fam_tab_viewerAt(place),
    };

/// Colours of the B4 cards in the current brightness.
class FamilyPalette {
  const FamilyPalette._({
    required this.card,
    required this.border,
    required this.pillBg,
    required this.pillFg,
    required this.ownerPillBg,
    required this.ownerPillFg,
    required this.pendingBg,
    required this.title,
  });

  final Color card;
  final Color border;
  final Color pillBg;
  final Color pillFg;
  final Color ownerPillBg;
  final Color ownerPillFg;
  final Color pendingBg;
  final Color title;

  static const _beige = Color(0xFFF1E6D3);
  static const _beigeInk = Color(0xFF4A3C2C);
  static const _ownerBg = Color(0xFFCDE8C8);

  factory FamilyPalette.of(BuildContext context) =>
      Theme.of(context).brightness == Brightness.dark
          ? const FamilyPalette._(
              card: DarkTokens.surface,
              border: DarkTokens.border,
              pillBg: DarkTokens.border,
              pillFg: DarkTokens.ink,
              ownerPillBg: DarkTokens.greenTint,
              ownerPillFg: DarkTokens.green,
              pendingBg: DarkTokens.bg,
              title: DarkTokens.green,
            )
          : const FamilyPalette._(
              card: AppTokens.white,
              border: AppTokens.border,
              pillBg: _beige,
              pillFg: _beigeInk,
              ownerPillBg: _ownerBg,
              ownerPillFg: AppTokens.deepGreen,
              pendingBg: AppTokens.bg,
              title: AppTokens.green,
            );
}

/// Small rounded label with the role word.
class RolePill extends StatelessWidget {
  const RolePill({super.key, required this.text, this.owner = false});

  final String text;
  final bool owner;

  @override
  Widget build(BuildContext context) {
    final pal = FamilyPalette.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: owner ? pal.ownerPillBg : pal.pillBg,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Text(
        text,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(
          fontSize: 13,
          fontWeight: FontWeight.w600,
          color: owner ? pal.ownerPillFg : pal.pillFg,
        ),
      ),
    );
  }
}

/// One member card of B4 (Members.dc.html): 48 dp avatar with presence (dot and word,
/// FR-PRES-01), name 17 bold, role pill and two 48 dp circle buttons: amber "কম্পন" and green
/// "কথা" (or "ভিডিও" for a viewer, who usually lives abroad). My own row has no buttons.
/// [onManage] (Owner/Admin only) makes the name open the role sheet.
class MemberRow extends StatelessWidget {
  const MemberRow({
    super.key,
    required this.member,
    required this.isMe,
    this.onManage,
    this.onBuzz,
    this.onTalk,
    this.onVideo,
  });

  static const double avatarSize = 48;
  static const double buttonSize = 48;

  final Member member;
  final bool isMe;
  final VoidCallback? onManage;
  final VoidCallback? onBuzz;
  final VoidCallback? onTalk;
  final VoidCallback? onVideo;

  /// Viewers get a video button instead of "কথা".
  bool get showsVideo => member.role == FamilyRole.viewer;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final pal = FamilyPalette.of(context);
    final pill = RolePill(
      text: roleWord(l10n, member.role, place: member.place),
      owner: member.role == FamilyRole.owner,
    );
    final name = Text(
      isMe ? l10n.fam_tab_you(member.name) : member.name,
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700),
    );

    Widget nameBlock = isMe
        ? Row(
            children: [
              Expanded(child: name),
              const SizedBox(width: 8),
              Flexible(child: pill),
            ],
          )
        : Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              name,
              const SizedBox(height: 2),
              pill,
            ],
          );
    if (onManage != null) {
      nameBlock = Semantics(
        button: true,
        label: l10n.fam_tab_manage(member.name),
        excludeSemantics: true,
        onTap: onManage,
        child: InkWell(
          key: ValueKey('fam-manage-${member.userId}'),
          borderRadius: BorderRadius.circular(12),
          onTap: onManage,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: AppTokens.touchMin),
            child: Align(
              alignment: AlignmentDirectional.centerStart,
              child: nameBlock,
            ),
          ),
        ),
      );
    } else {
      nameBlock = Semantics(
        label:
            '${member.name}, ${roleWord(l10n, member.role, place: member.place)}',
        excludeSemantics: true,
        child: nameBlock,
      );
    }

    return Container(
      key: ValueKey('fam-row-${member.userId}'),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: pal.card,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: pal.border),
      ),
      child: Row(
        children: [
          MemberAvatar(
            m: member,
            size: avatarSize,
            live: true,
            showLabel: true,
          ),
          const SizedBox(width: 10),
          Expanded(child: nameBlock),
          if (!isMe) ...[
            const SizedBox(width: 8),
            _CircleButton(
              key: ValueKey('fam-buzz-${member.userId}'),
              label: l10n.fam_tab_buzz,
              icon: Icons.vibration,
              bg: AppTokens.amber,
              fg: AppTokens.ink,
              onTap: onBuzz,
            ),
            const SizedBox(width: 8),
            if (showsVideo)
              _CircleButton(
                key: ValueKey('fam-video-${member.userId}'),
                label: l10n.fam_tab_video,
                icon: Icons.videocam_outlined,
                bg: AppTokens.green,
                fg: AppTokens.white,
                onTap: onVideo,
              )
            else
              _CircleButton(
                key: ValueKey('fam-talk-${member.userId}'),
                label: l10n.fam_tab_talk,
                icon: Icons.chat_bubble_outline,
                bg: AppTokens.green,
                fg: AppTokens.white,
                onTap: onTalk,
              ),
          ],
        ],
      ),
    );
  }
}

/// The dashed row of an invite nobody has accepted yet.
class PendingInviteRow extends StatelessWidget {
  const PendingInviteRow({
    super.key,
    required this.title,
    required this.status,
  });

  final String title;
  final String status;

  @override
  Widget build(BuildContext context) {
    final pal = FamilyPalette.of(context);
    final scheme = Theme.of(context).colorScheme;
    return CustomPaint(
      painter: _DashedBorder(color: pal.border),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: pal.pendingBg,
          borderRadius: BorderRadius.circular(20),
        ),
        child: Row(
          children: [
            Container(
              width: MemberRow.avatarSize,
              height: MemberRow.avatarSize,
              alignment: Alignment.center,
              decoration:
                  BoxDecoration(color: pal.pillBg, shape: BoxShape.circle),
              child: Text(
                '?',
                style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w700,
                  color: scheme.onSurfaceVariant,
                ),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  Text(
                    status,
                    style: TextStyle(
                      fontSize: 13,
                      color: scheme.onSurfaceVariant,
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

class _CircleButton extends StatelessWidget {
  const _CircleButton({
    super.key,
    required this.label,
    required this.icon,
    required this.bg,
    required this.fg,
    required this.onTap,
  });

  final String label;
  final IconData icon;
  final Color bg;
  final Color fg;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: label,
      excludeSemantics: true,
      onTap: onTap,
      child: Material(
        color: bg,
        shape: const CircleBorder(),
        child: InkWell(
          customBorder: const CircleBorder(),
          onTap: onTap,
          child: SizedBox(
            width: MemberRow.buttonSize,
            height: MemberRow.buttonSize,
            child: Icon(icon, size: 24, color: fg),
          ),
        ),
      ),
    );
  }
}

/// A 1 dp dashed rounded border (CSS `border-style: dashed`).
class _DashedBorder extends CustomPainter {
  _DashedBorder({required this.color});

  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.5;
    final path = Path()
      ..addRRect(
        RRect.fromRectAndRadius(
          Offset.zero & size,
          const Radius.circular(20),
        ).deflate(0.75),
      );
    for (final metric in path.computeMetrics()) {
      var d = 0.0;
      while (d < metric.length) {
        canvas.drawPath(metric.extractPath(d, d + 6), paint);
        d += 10;
      }
    }
  }

  @override
  bool shouldRepaint(_DashedBorder old) => old.color != color;
}
