import 'package:flutter/material.dart';

import '../../../core/theme/tokens.dart';

/// "আম্মু যোগ দিয়েছেন" / "দাদি আসছেন…": 36 dp avatar and a status line.
class ParticipantChip extends StatelessWidget {
  const ParticipantChip({
    super.key,
    required this.name,
    required this.text,
    this.avatarIndex = 0,
  });

  final String name;
  final String text;
  final int avatarIndex;

  @override
  Widget build(BuildContext context) {
    final colors = AppTokens.avatars[avatarIndex % AppTokens.avatars.length];
    return Container(
      padding: const EdgeInsets.all(8),
      decoration: BoxDecoration(
        color: const Color(0xFF2A241C),
        borderRadius: BorderRadius.circular(16),
      ),
      child: Row(
        children: [
          Container(
            width: 36,
            height: 36,
            alignment: Alignment.center,
            decoration: BoxDecoration(shape: BoxShape.circle, color: colors.bg),
            child: Text(
              name.isEmpty ? '' : String.fromCharCodes(name.runes.take(2)),
              style: TextStyle(
                fontWeight: FontWeight.w700,
                color: colors.fg,
                fontSize: 14,
              ),
            ),
          ),
          const SizedBox(width: 8),
          Flexible(
            child: Text(
              text,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 14, color: AppTokens.white),
            ),
          ),
        ],
      ),
    );
  }
}
