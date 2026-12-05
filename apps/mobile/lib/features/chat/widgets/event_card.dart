import 'package:flutter/material.dart';

import 'chat_palette.dart';

/// Look of a system card.
enum EventCardKind { buzz, expense, call, system }

/// A centred system card in the thread (FR-CHAT-05, FR-NUDGE-07): buzz on amber tint, expense on
/// green tint (tappable to open the transaction), calls and other events on the day-chip colour.
/// Board: Chat.dc.html.
class EventCard extends StatelessWidget {
  const EventCard({
    super.key,
    required this.kind,
    required this.text,
    this.onTap,
  });

  final EventCardKind kind;
  final String text;
  final VoidCallback? onTap;

  static EventCardKind kindOf(String messageKind) => switch (messageKind) {
        'nudge' => EventCardKind.buzz,
        'expense' => EventCardKind.expense,
        'call' => EventCardKind.call,
        _ => EventCardKind.system,
      };

  @override
  Widget build(BuildContext context) {
    final p = ChatPalette.of(context);
    final (bg, fg, icon) = switch (kind) {
      EventCardKind.buzz => (p.buzzTint, p.onBuzzTint, Icons.vibration),
      EventCardKind.expense => (
          p.greenTint,
          p.onGreenTint,
          Icons.receipt_long_outlined
        ),
      EventCardKind.call => (p.chip, p.ink, Icons.videocam_outlined),
      EventCardKind.system => (p.chip, p.ink, Icons.info_outline),
    };
    final content = Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 22, color: fg),
          const SizedBox(width: 8),
          Flexible(
            child: Text(
              text,
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: 15,
                fontWeight: FontWeight.w600,
                color: fg,
              ),
            ),
          ),
        ],
      ),
    );
    return Center(
      child: Semantics(
        button: onTap != null,
        child: Material(
          color: bg,
          borderRadius: BorderRadius.circular(16),
          clipBehavior: Clip.antiAlias,
          child: onTap == null
              ? content
              : InkWell(
                  onTap: onTap,
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 48),
                    child: Center(widthFactor: 1, child: content),
                  ),
                ),
        ),
      ),
    );
  }
}
