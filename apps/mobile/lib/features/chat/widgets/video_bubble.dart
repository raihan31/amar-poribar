import 'package:flutter/material.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/theme/tokens.dart';
import '../../../domain/models/member.dart';
import 'chat_palette.dart';
import 'text_bubble.dart';

/// A video message (FR-VMSG-01 bubble): 190×124, 56 dp play disc, caption
/// "তানভীরের ভিডিও · ০:২৪". The player is a later task; [onPlay] is its hook.
/// Board: Chat.dc.html.
class VideoBubble extends StatelessWidget {
  const VideoBubble({
    super.key,
    required this.caption,
    required this.mine,
    this.sender,
    this.senderId = '',
    this.onPlay,
  });

  final String caption;
  final bool mine;
  final Member? sender;
  final String senderId;
  final VoidCallback? onPlay;

  static const Size size = Size(190, 124);
  static const double discSize = 56;

  @override
  Widget build(BuildContext context) {
    final radius = mine ? mineRadius : othersRadius;
    final tile = Semantics(
      container: true,
      button: true,
      label: '${context.l10n.chat_playVideo}, $caption',
      excludeSemantics: true,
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
                    child: const Icon(
                      Icons.play_arrow,
                      size: 30,
                      color: ChatPalette.video,
                    ),
                  ),
                ),
                Positioned(
                  left: 12,
                  right: 8,
                  bottom: 8,
                  child: Text(
                    caption,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 13,
                      color: AppTokens.white,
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
