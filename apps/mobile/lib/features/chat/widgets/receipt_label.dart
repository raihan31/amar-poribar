import 'package:flutter/material.dart';

import '../../../core/l10n/l10n_x.dart';
import '../data/chat_repository.dart';
import '../ui/chat_format.dart';

/// Time under a bubble, with the receipt in words on my last message (FR-CHAT-03):
/// "সন্ধ্যা ৬:০৫ · পৌঁছেছে ✓✓". Never ticks alone.
class ReceiptLabel extends StatelessWidget {
  const ReceiptLabel({
    super.key,
    required this.time,
    this.receipt,
    required this.color,
    this.alignEnd = false,
  });

  final String time;

  /// Shown only when set (my last message).
  final ChatReceipt? receipt;
  final Color color;
  final bool alignEnd;

  @override
  Widget build(BuildContext context) {
    final r = receipt;
    final text = r == null ? time : '$time · ${receiptWords(context.l10n, r)}';
    return Padding(
      padding: const EdgeInsets.only(top: 2),
      child: Text(
        text,
        textAlign: alignEnd ? TextAlign.right : TextAlign.left,
        style: TextStyle(fontSize: 12, color: color),
      ),
    );
  }
}
