import 'package:flutter/material.dart';

import '../../../core/theme/tokens.dart';
import '../../../domain/models/member.dart';
import '../../../domain/models/role.dart';
import '../../../ui/member_avatar.dart';
import 'chat_palette.dart';

/// Bubble corners: others 20/20/20/6 (tail bottom left), mine 20/20/6/20 (tail bottom right).
const BorderRadius othersRadius = BorderRadius.only(
  topLeft: Radius.circular(20),
  topRight: Radius.circular(20),
  bottomRight: Radius.circular(20),
  bottomLeft: Radius.circular(6),
);
const BorderRadius mineRadius = BorderRadius.only(
  topLeft: Radius.circular(20),
  topRight: Radius.circular(20),
  bottomRight: Radius.circular(6),
  bottomLeft: Radius.circular(20),
);

/// Name colour of a sender: the avatar's initial colour (its background in dark mode, where the
/// initial colour is too dark to read).
Color senderColor(BuildContext context, Member? m) {
  final c =
      AppTokens.avatars[(m?.avatarIndex ?? 0).abs() % AppTokens.avatars.length];
  return ChatPalette.of(context).dark ? c.bg : c.fg;
}

/// Someone else's message: a 36 dp avatar left of [child], bottoms aligned.
class SenderRow extends StatelessWidget {
  const SenderRow({
    super.key,
    required this.sender,
    required this.senderId,
    required this.child,
    this.maxWidth = 290,
  });

  final Member? sender;
  final String senderId;
  final Widget child;
  final double maxWidth;

  static const double avatarSize = 36;

  @override
  Widget build(BuildContext context) {
    return Align(
      alignment: Alignment.centerLeft,
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: maxWidth),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            MemberAvatar(
              m: sender ??
                  Member(
                    userId: senderId,
                    name: '',
                    role: FamilyRole.member,
                  ),
              size: avatarSize,
            ),
            const SizedBox(width: 8),
            Flexible(child: child),
          ],
        ),
      ),
    );
  }
}

/// A text message (FR-CHAT-02). Others: white with a border and the sender's name; mine: green
/// with white text, on the right. Long-press opens the message sheet. Board: Chat.dc.html.
class TextBubble extends StatelessWidget {
  const TextBubble({
    super.key,
    required this.text,
    required this.mine,
    required this.footer,
    this.sender,
    this.senderId = '',
    this.deleted = false,
    this.onLongPress,
  });

  final String text;
  final bool mine;

  /// Time (and receipt on my last message), see `ReceiptLabel`.
  final Widget footer;
  final Member? sender;
  final String senderId;
  final bool deleted;
  final VoidCallback? onLongPress;

  static const double textSize = 18;

  @override
  Widget build(BuildContext context) {
    final p = ChatPalette.of(context);
    final ink = mine ? p.onMine : p.ink;
    final body = Text(
      text,
      style: TextStyle(
        fontSize: textSize,
        height: 1.35,
        color: deleted ? (mine ? p.onMine : p.muted) : ink,
        fontStyle: deleted ? FontStyle.italic : FontStyle.normal,
      ),
    );
    final bubble = Material(
      color: mine ? p.mine : p.bubble,
      shape: RoundedRectangleBorder(
        borderRadius: mine ? mineRadius : othersRadius,
        side: mine ? BorderSide.none : BorderSide(color: p.border),
      ),
      child: InkWell(
        borderRadius: mine ? mineRadius : othersRadius,
        onLongPress: onLongPress,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment:
                mine ? CrossAxisAlignment.end : CrossAxisAlignment.start,
            children: [
              if (!mine && sender != null)
                Text(
                  sender!.name,
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                    color: senderColor(context, sender),
                  ),
                ),
              body,
              footer,
            ],
          ),
        ),
      ),
    );
    if (mine) {
      return Align(
        alignment: Alignment.centerRight,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 290),
          child: bubble,
        ),
      );
    }
    return SenderRow(sender: sender, senderId: senderId, child: bubble);
  }
}
