import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/theme/tokens.dart';
import '../domain/models/member.dart';
import '../features/presence/state/presence_provider.dart';

/// Initial in a colour pair with a presence dot. Board: Family.dc.html.
///
/// Presence (FR-PRES-01): an explicit [online] wins; with [live] the avatar follows
/// `presenceProvider` (falling back to `m.online` / `m.lastSeen` until the server has said
/// anything about this member); otherwise no dot. The word is always beside the colour in the
/// screen-reader label, and on screen with [showLabel]: "অনলাইন" / "অফলাইন", prefixed by
/// [place] ("রিয়াদ · অনলাইন") and, when offline, followed by "last seen" in words
/// ("অফলাইন · আজ সকালে"). Hidden users have no last seen.
class MemberAvatar extends ConsumerWidget {
  const MemberAvatar({
    super.key,
    required this.m,
    this.size = 56,
    this.online,
    this.showLabel = false,
    this.live = false,
    this.place,
  });

  static const double dotSize = 16;
  static const double ringWidth = 3;
  static const String onlineWord = 'অনলাইন';
  static const String offlineWord = 'অফলাইন';

  final Member m;
  final double size;

  /// Null hides presence entirely (unless [live]).
  final bool? online;
  final bool showLabel;

  /// Read the member's presence from `presenceProvider`.
  final bool live;

  /// Place label the member set in their profile (e.g. "রিয়াদ"); shown before the word.
  final String? place;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final Presence? presence;
    if (online != null) {
      presence = Presence(userId: m.userId, online: online!);
    } else if (live) {
      presence = ref.watch(memberPresenceProvider(m.userId)) ??
          Presence(userId: m.userId, online: m.online, lastSeen: m.lastSeen);
    } else {
      presence = null;
    }
    final isOnline = presence?.online;
    final c = AppTokens.avatars[m.avatarIndex.abs() % AppTokens.avatars.length];
    final initial =
        m.name.isEmpty ? '' : String.fromCharCode(m.name.runes.first);
    final avatar = SizedBox(
      width: size,
      height: size,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          Container(
            width: size,
            height: size,
            alignment: Alignment.center,
            decoration: BoxDecoration(color: c.bg, shape: BoxShape.circle),
            child: Text(
              initial,
              style: TextStyle(
                fontSize: size * 0.42,
                fontWeight: FontWeight.w700,
                color: c.fg,
              ),
            ),
          ),
          if (isOnline != null)
            Positioned(
              right: -2,
              bottom: -2,
              child: Container(
                width: dotSize + ringWidth * 2,
                height: dotSize + ringWidth * 2,
                decoration: const BoxDecoration(
                  color: AppTokens.bg,
                  shape: BoxShape.circle,
                ),
                alignment: Alignment.center,
                child: Container(
                  width: dotSize,
                  height: dotSize,
                  decoration: BoxDecoration(
                    color: isOnline ? AppTokens.green : AppTokens.muted,
                    shape: BoxShape.circle,
                  ),
                ),
              ),
            ),
        ],
      ),
    );
    final word = presence == null
        ? ''
        : presenceLabel(
            presence,
            Localizations.maybeLocaleOf(context) ?? const Locale('bn'),
            place: place,
          );
    final withLabel = showLabel && presence != null;
    return Semantics(
      container: true,
      button: true,
      label: presence == null ? m.name : '${m.name}, $word',
      excludeSemantics: true,
      child: withLabel
          ? Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                avatar,
                const SizedBox(width: 10),
                Text(
                  word,
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w600,
                    color: AppTokens.muted,
                  ),
                ),
              ],
            )
          : avatar,
    );
  }
}

/// "অনলাইন" / "অফলাইন", with the place first and, when offline, the last seen in words:
/// "রিয়াদ · অফলাইন · গতকাল". [now] is for tests.
String presenceLabel(
  Presence p,
  Locale locale, {
  String? place,
  DateTime? now,
}) {
  final parts = <String>[
    if (place != null && place.isNotEmpty) place,
    p.online ? MemberAvatar.onlineWord : MemberAvatar.offlineWord,
    if (p.lastSeenWords(locale, now: now) case final seen?) seen,
  ];
  return parts.join(' · ');
}
