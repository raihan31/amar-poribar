import 'package:flutter/material.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money_format.dart';
import '../../../core/theme/tokens.dart';
import '../../../domain/models/member.dart';
import '../../../domain/models/role.dart';
import '../../../l10n/gen/app_localizations.dart';
import '../../../ui/member_avatar.dart';
import '../../transactions/data/transaction_repository.dart' show dayHeader;
import '../data/chat_repository.dart';
import '../ui/chat_format.dart';
import 'chat_palette.dart';

/// The 20 dp icon before a preview, by the last message's kind (FR-CHAT-04).
IconData previewIcon(String kind) => switch (kind) {
  'voice' => Icons.mic_none,
  'video' => Icons.videocam_outlined,
  'nudge' => Icons.vibration,
  'expense' => Icons.receipt_long_outlined,
  'call' => Icons.call_outlined,
  _ => Icons.chat_bubble_outline,
};

/// The preview line: the text itself, or the word for a non-text kind ("ভয়েস মেসেজ",
/// "ভিডিও", "কম্পন: খেতে আসুন", "খরচ: বিদ্যুৎ বিল ৳ ২,৩৪০").
String previewText(AppLocalizations l10n, ConversationSummary c) {
  final text = c.lastPreview.trim();
  if (text == chatDeletedPreview) return l10n.chat_deleted;
  String word(String kind) =>
      text.isEmpty ? kind : l10n.chat_list_previewWithText(kind, text);
  String media(String label, String serverLabel) =>
      text.isEmpty || text == serverLabel ? label : '$label $text';
  return switch (c.lastKind) {
    'voice' => media(l10n.chat_list_previewVoice, 'ভয়েস মেসেজ'),
    'video' => media(l10n.chat_list_previewVideo, 'ভিডিও মেসেজ'),
    'nudge' => word(l10n.chat_list_previewBuzz),
    'expense' => word(l10n.chat_list_previewExpense),
    'call' => text.isEmpty ? l10n.chat_list_previewCall : text,
    _ => text,
  };
}

/// When the last message came, in words (Asia/Dhaka): "এইমাত্র", "৫ মিনিট আগে",
/// "সন্ধ্যা ৬:০৫" today, "গতকাল", the weekday within a week ("রবিবার"), else "২ নভেম্বর".
String conversationTime(
  AppLocalizations l10n,
  String? iso,
  DateTime now,
  NumeralStyle style,
) {
  if (iso == null || iso.isEmpty) return '';
  final at = DateTime.parse(iso).toUtc();
  final ago = now.toUtc().difference(at);
  if (ago < const Duration(minutes: 1)) return l10n.chat_list_justNow;
  if (ago < const Duration(hours: 1)) {
    return l10n.chat_list_minutesAgo(chatDigits('${ago.inMinutes}', style));
  }
  const dhaka = Duration(hours: 6);
  DateTime day(DateTime d) {
    final l = d.toUtc().add(dhaka);
    return DateTime.utc(l.year, l.month, l.day);
  }

  final atDay = day(at);
  final days = day(now).difference(atDay).inDays;
  if (days <= 0) return chatTime(l10n, iso, style);
  if (days == 1) return l10n.chat_list_yesterday;
  if (days < 7) {
    return switch (atDay.weekday) {
      DateTime.sunday => l10n.chat_list_sunday,
      DateTime.monday => l10n.chat_list_monday,
      DateTime.tuesday => l10n.chat_list_tuesday,
      DateTime.wednesday => l10n.chat_list_wednesday,
      DateTime.thursday => l10n.chat_list_thursday,
      DateTime.friday => l10n.chat_list_friday,
      _ => l10n.chat_list_saturday,
    };
  }
  return dayHeader(iso, now);
}

/// One conversation (FR-CHAT-04). Board: ChatList.dc.html.
///
/// 56 dp avatar (the group shows three overlapped member avatars), title 18 bold, preview 15
/// with a 20 dp type icon, time in words, red unread badge in Bangla digits (bold title and a
/// green border when unread). A direct row adds the other person's presence, dot **and** word
/// (FR-PRES-01).
class ConversationRow extends StatelessWidget {
  const ConversationRow({
    super.key,
    required this.conversation,
    required this.time,
    required this.members,
    required this.me,
    required this.style,
    required this.onTap,
  });

  final ConversationSummary conversation;
  final String time;
  final List<Member> members;
  final String? me;
  final NumeralStyle style;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final p = ChatPalette.of(context);
    final c = conversation;
    final unread = c.unread > 0;
    final other = c.isGroup
        ? null
        : members.where((m) => m.userId == c.otherUserId).firstOrNull ??
              Member(
                userId: c.otherUserId ?? c.id,
                name: c.title,
                role: FamilyRole.member,
              );
    final unreadDigits = chatDigits('${c.unread}', style);

    return Material(
      color: p.bubble,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(20),
        side: BorderSide(
          color: unread ? p.green : p.border,
          width: unread ? 2 : 1,
        ),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 72),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            child: Row(
              children: [
                if (other == null)
                  _GroupAvatar(members: members, me: me, ring: p.bubble)
                else
                  ExcludeSemantics(child: MemberAvatar(m: other, size: 56)),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        c.title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 18,
                          fontWeight: unread
                              ? FontWeight.w700
                              : FontWeight.w600,
                          color: p.ink,
                        ),
                      ),
                      Row(
                        children: [
                          Icon(
                            previewIcon(c.lastKind),
                            key: ValueKey('preview-icon-${c.id}'),
                            size: 20,
                            color: p.muted,
                          ),
                          const SizedBox(width: 6),
                          Expanded(
                            child: Text(
                              previewText(l10n, c),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(fontSize: 15, color: p.muted),
                            ),
                          ),
                        ],
                      ),
                      if (other != null)
                        Padding(
                          padding: const EdgeInsets.only(top: 4),
                          child: MemberAvatar(
                            m: other,
                            size: 24,
                            live: true,
                            showLabel: true,
                          ),
                        ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(time, style: TextStyle(fontSize: 13, color: p.muted)),
                    if (unread) ...[
                      const SizedBox(height: 4),
                      Semantics(
                        label: l10n.chat_list_unread(unreadDigits),
                        excludeSemantics: true,
                        child: Container(
                          key: ValueKey('unread-${c.id}'),
                          constraints: const BoxConstraints(minWidth: 24),
                          height: 24,
                          padding: const EdgeInsets.symmetric(horizontal: 6),
                          alignment: Alignment.center,
                          decoration: BoxDecoration(
                            color: AppTokens.danger,
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: Text(
                            unreadDigits,
                            style: const TextStyle(
                              fontSize: 14,
                              height: 1.1,
                              fontWeight: FontWeight.w700,
                              color: AppTokens.white,
                            ),
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// The family group: three overlapped member avatars in 56 dp (others first), or "সবাই" on green
/// tint while the members are not known.
class _GroupAvatar extends StatelessWidget {
  const _GroupAvatar({
    required this.members,
    required this.me,
    required this.ring,
  });

  final List<Member> members;
  final String? me;
  final Color ring;

  static const double _box = 56;
  static const double _ring = 2;
  static const double _avatar = 30;

  @override
  Widget build(BuildContext context) {
    final p = ChatPalette.of(context);
    final shown = [
      ...members.where((m) => m.userId != me),
      ...members.where((m) => m.userId == me),
    ].take(3).toList();
    if (shown.isEmpty) {
      return Container(
        width: _box,
        height: _box,
        alignment: Alignment.center,
        decoration: BoxDecoration(color: p.greenTint, shape: BoxShape.circle),
        child: Text(
          context.l10n.chat_everyone,
          style: TextStyle(
            fontSize: 15,
            fontWeight: FontWeight.w700,
            color: p.onGreenTint,
          ),
        ),
      );
    }
    // Two on top, one below in the middle; fewer are centred.
    const spots = <List<Offset>>[
      [Offset(11, 11)],
      [Offset(0, 11), Offset(22, 11)],
      [Offset(0, 0), Offset(22, 0), Offset(11, 22)],
    ];
    final at = spots[shown.length - 1];
    return ExcludeSemantics(
      child: SizedBox(
        width: _box,
        height: _box,
        child: Stack(
          children: [
            for (var i = 0; i < shown.length; i++)
              Positioned(
                left: at[i].dx,
                top: at[i].dy,
                child: Container(
                  padding: const EdgeInsets.all(_ring),
                  decoration: BoxDecoration(
                    color: ring,
                    shape: BoxShape.circle,
                  ),
                  child: MemberAvatar(m: shown[i], size: _avatar),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
