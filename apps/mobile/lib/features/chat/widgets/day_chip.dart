import 'package:flutter/material.dart';

import 'chat_palette.dart';

/// Date divider in the thread: "আজ", "গতকাল" or "৮ নভেম্বর". Board: Chat.dc.html.
class DayChip extends StatelessWidget {
  const DayChip(this.label, {super.key});

  final String label;

  @override
  Widget build(BuildContext context) {
    final p = ChatPalette.of(context);
    return Center(
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
        decoration: BoxDecoration(
          color: p.chip,
          borderRadius: BorderRadius.circular(12),
        ),
        child: Text(label, style: TextStyle(fontSize: 13, color: p.muted)),
      ),
    );
  }
}
