import 'package:flutter/material.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/theme/tokens.dart';
import '../../../domain/models/member.dart';
import 'chat_palette.dart';
import 'text_bubble.dart';

/// A video message (FR-VMSG-01 bubble): 190×124, 56 dp play disc, caption
/// "তানভীরের ভিডিও · ০:২৪".
/// Board: Chat.dc.html.
class VideoBubble extends StatelessWidget {
  const VideoBubble({
    super.key,
    required this.caption,
    required this.mine,
    this.sender,
    this.senderId = '',
    this.onPlay,
    this.icon = Icons.play_arrow,
    this.actionLabel,
    this.status,
  });

  final String caption;
  final bool mine;
  final Member? sender;
  final String senderId;
  final VoidCallback? onPlay;
  final IconData icon;
  final String? actionLabel;
  final String? status;

  static const Size size = Size(190, 124);
  static const double discSize = 56;

  @override
  Widget build(BuildContext context) {
    final radius = mine ? mineRadius : othersRadius;
    final tile = Semantics(
      container: true,
      button: true,
      label: '${actionLabel ?? context.l10n.chat_playVideo}, $caption',
      excludeSemantics: true,
      onTap: onPlay,
      child: Material(
        color: ChatPalette.video,
        shape: RoundedRectangleBorder(borderRadius: radius),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onPlay ?? () {},
          child: SizedBox.fromSize(
            size: size,
            child: Stack(
              children: [
                Center(
                  child: Container(
                    width: discSize,
                    height: discSize,
                    decoration: const BoxDecoration(
                      color: AppTokens.white,
                      shape: BoxShape.circle,
                    ),
                    child: Icon(
                      icon,
                      size: 30,
                      color: ChatPalette.video,
                    ),
                  ),
                ),
                Positioned(
                  left: 12,
                  right: 8,
                  bottom: 8,
                  child: DefaultTextStyle.merge(
                    style:
                        const TextStyle(fontSize: 13, color: AppTokens.white),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(caption),
                        if (status != null) Text(status!),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (mine) {
      return Align(alignment: Alignment.centerRight, child: tile);
    }
    return SenderRow(
      sender: sender,
      senderId: senderId,
      maxWidth: 234,
      child: tile,
    );
  }
}
