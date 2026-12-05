import 'package:flutter/material.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../domain/models/member.dart';
import 'chat_palette.dart';
import 'text_bubble.dart';

/// A voice note (FR-VNOTE-03 bubble): 52 dp play button, waveform and "দাদির ভয়েস · ০:১৮".
/// Board: Chat.dc.html.
class VoiceBubble extends StatelessWidget {
  const VoiceBubble({
    super.key,
    required this.caption,
    required this.mine,
    this.footer,
    this.sender,
    this.senderId = '',
    this.onPlay,
    this.icon = Icons.play_arrow,
    this.actionLabel,
    this.messageLabel,
    this.status,
    this.position,
    this.speedControl,
  });

  final String caption;
  final bool mine;

  /// Time / receipt row, when shown.
  final Widget? footer;
  final Member? sender;
  final String senderId;
  final VoidCallback? onPlay;
  final IconData icon;
  final String? actionLabel;
  final String? messageLabel;
  final String? status;
  final double? position;
  final Widget? speedControl;

  static const double playSize = 52;

  /// Bar heights of the board's waveform (12 bars, 4 wide, 8 apart, in a 24 high box).
  static const List<double> bars = [6, 16, 10, 20, 8, 14, 6, 18, 10, 4, 12, 6];

  @override
  Widget build(BuildContext context) {
    final p = ChatPalette.of(context);
    final l10n = context.l10n;
    final bubble = Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: p.bubble,
        border: Border.all(color: p.border),
        borderRadius: mine ? mineRadius : othersRadius,
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Semantics(
            container: true,
            button: true,
            label: actionLabel ?? l10n.chat_playVoice,
            excludeSemantics: true,
            onTap: onPlay,
            child: Material(
              color: p.green,
              shape: const CircleBorder(),
              child: InkWell(
                customBorder: const CircleBorder(),
                onTap: onPlay ?? () {},
                child: SizedBox(
                  width: playSize,
                  height: playSize,
                  child: Icon(icon, size: 28, color: p.onGreen),
                ),
              ),
            ),
          ),
          const SizedBox(width: 10),
          Flexible(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                ExcludeSemantics(
                  child: _Waveform(
                    color: p.green,
                    unplayedColor: p.muted,
                    progress: position,
                  ),
                ),
                const SizedBox(height: 4),
                Semantics(
                  label: messageLabel,
                  container: messageLabel != null,
                  excludeSemantics: messageLabel != null,
                  child: Text(
                    caption,
                    style: TextStyle(fontSize: 12, color: p.muted),
                  ),
                ),
                if (status != null)
                  Text(status!, style: TextStyle(fontSize: 12, color: p.muted)),
                if (footer != null) footer!,
              ],
            ),
          ),
          if (speedControl != null) speedControl!,
        ],
      ),
    );
    if (mine) {
      return Align(
        alignment: Alignment.centerRight,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 310),
          child: bubble,
        ),
      );
    }
    return SenderRow(
      sender: sender,
      senderId: senderId,
      maxWidth: 310,
      child: bubble,
    );
  }
}

class _Waveform extends StatelessWidget {
  const _Waveform({
    required this.color,
    required this.unplayedColor,
    this.progress,
  });

  final Color color;
  final Color unplayedColor;
  final double? progress;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 92,
      height: 24,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          for (var i = 0; i < VoiceBubble.bars.length; i++) ...[
            if (i > 0) const SizedBox(width: 4),
            Container(
              width: 4,
              height: VoiceBubble.bars[i],
              decoration: BoxDecoration(
                color: progress == null ||
                        (i + 1) / VoiceBubble.bars.length <= progress!
                    ? color
                    : unplayedColor,
                borderRadius: BorderRadius.circular(2),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
