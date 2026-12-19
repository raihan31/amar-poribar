import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../app/buzz_wiring.dart';
import '../../../app/redirects.dart';
import '../../../core/l10n/l10n_x.dart';
import '../../../core/theme/tokens.dart';
import '../../../domain/models/member.dart';
import '../../call/ui/call_picker_sheet.dart';
import '../../chat/state/chat_providers.dart';
import '../../family/state/family_providers.dart';
import '../state/buzz_providers.dart';
import '../state/incoming_providers.dart';

/// Screen 6 "কম্পন এসেছে" (T-MOB-43, FR-NUDGE-02, -03, -04; board Incoming.dc.html): a full-screen
/// amber card with the phrase in big type and three large replies. Route `/buzz/incoming/:nudgeId`.
/// Works over the lock screen (`showWhenLocked` / `turnScreenOn` on `MainActivity`).
class IncomingBuzzScreen extends ConsumerStatefulWidget {
  const IncomingBuzzScreen({super.key, required this.nudgeId});

  final String nudgeId;

  @override
  ConsumerState<IncomingBuzzScreen> createState() => _IncomingBuzzScreenState();
}

class _IncomingBuzzScreenState extends ConsumerState<IncomingBuzzScreen>
    with SingleTickerProviderStateMixin {
  late final AnimationController _pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1200),
  );
  bool _opened = false;
  bool _replying = false;

  @override
  void initState() {
    super.initState();
    unawaited(_onOpen());
  }

  /// On open: seen, spoken, notification gone, guide remembered (task steps 2 and 5).
  Future<void> _onOpen() async {
    final nudge = await ref.read(incomingNudgeProvider(widget.nudgeId).future);
    if (!mounted || _opened) return;
    _opened = true;
    if (nudge == null) return;
    try {
      await ref.read(nudgeRepositoryProvider).markSeen(widget.nudgeId);
    } catch (_) {
      // Offline: the reply (or the next sync) tells the sender.
    }
    unawaited(ref.read(buzzNotificationCancelProvider)(widget.nudgeId));
    unawaited(ref.read(nudgeSpeakerProvider).speak(nudge.phraseText));
    unawaited(ref.read(fullScreenGuideProvider).noteReceived());
  }

  @override
  void dispose() {
    _pulse.dispose();
    super.dispose();
  }

  void _leave() {
    if (!mounted) return;
    if (Navigator.of(context).canPop()) {
      Navigator.of(context).pop();
    } else {
      final router = GoRouter.maybeOf(context);
      if (router != null) router.go(Routes.home);
    }
  }

  Future<void> _reply(NudgeReply reply, String fromUserId) async {
    if (_replying) return;
    setState(() => _replying = true);
    try {
      await ref.read(nudgeRepositoryProvider).reply(widget.nudgeId, reply);
    } catch (_) {
      if (mounted) setState(() => _replying = false);
      return;
    }
    if (reply == NudgeReply.call) {
      await _startCall(fromUserId);
      return;
    }
    _leave();
  }

  /// Video call if enabled, else the phone dialer for a known number, else the chat.
  Future<void> _startCall(String userId) async {
    final video = ref.read(videoCallStarterProvider);
    if (video != null && await video(userId)) return;
    if (!mounted) return;
    if (await startCallAndOpen(context, ref, userId, quiet: true)) return;
    final phone = await ref.read(memberPhoneProvider(userId).future);
    if (phone != null && phone.isNotEmpty) {
      try {
        await ref.read(dialerProvider)(phone);
      } catch (_) {}
      _leave();
      return;
    }
    try {
      final id = await ref.read(chatRepositoryProvider).openDirect(userId);
      if (!mounted) return;
      final router = GoRouter.maybeOf(context);
      if (router != null) {
        router.go(Routes.home);
        unawaited(router.push('/talk/$id'));
      } else {
        _leave();
      }
    } catch (_) {
      _leave();
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final nudge = ref.watch(incomingNudgeProvider(widget.nudgeId));
    final members = ref.watch(membersProvider).valueOrNull ?? const <Member>[];
    final reduce = MediaQuery.disableAnimationsOf(context);
    if (reduce) {
      _pulse.stop();
    } else if (!_pulse.isAnimating) {
      unawaited(_pulse.repeat());
    }

    return Scaffold(
      backgroundColor: AppTokens.amber,
      body: nudge.when(
        loading: () => const SizedBox.shrink(),
        error: (_, __) => _Missing(text: l10n.buzz_incoming_missing),
        data: (n) {
          if (n == null) return _Missing(text: l10n.buzz_incoming_missing);
          final sender =
              members.where((m) => m.userId == n.fromUserId).firstOrNull;
          final name = sender?.name ?? '';
          return DefaultTextStyle.merge(
            style: const TextStyle(color: AppTokens.ink),
            child: SafeArea(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 24),
                child: Column(
                  children: [
                    const SizedBox(height: 56),
                    _Rings(
                      pulse: _pulse,
                      animating: !reduce,
                      initial: name.isEmpty
                          ? ''
                          : String.fromCharCodes(name.runes.take(1)),
                      avatarIndex: sender?.avatarIndex ?? 0,
                    ),
                    const SizedBox(height: 20),
                    Text(
                      l10n.buzz_incoming_from(name),
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      n.phraseText,
                      key: const Key('incoming-phrase'),
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                        fontSize: 44,
                        fontWeight: FontWeight.w700,
                        height: 1.15,
                      ),
                    ),
                    const SizedBox(height: 12),
                    _SpeakingChip(
                      text: l10n.buzz_incoming_speaking(n.phraseText),
                    ),
                    const Spacer(),
                    _Pill(
                      key: const Key('incoming-coming'),
                      label: l10n.buzz_incoming_coming,
                      height: 80,
                      fontSize: 24,
                      filled: true,
                      icon: Icons.check,
                      iconSize: 34,
                      onTap: () => _reply(NudgeReply.coming, n.fromUserId),
                    ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Expanded(
                          child: _Pill(
                            key: const Key('incoming-later'),
                            label: l10n.buzz_incoming_later,
                            height: 64,
                            fontSize: 18,
                            onTap: () => _reply(NudgeReply.later, n.fromUserId),
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: _Pill(
                            key: const Key('incoming-call'),
                            label: l10n.buzz_incoming_call,
                            height: 64,
                            fontSize: 18,
                            icon: Icons.call_outlined,
                            iconSize: 24,
                            onTap: () => _reply(NudgeReply.call, n.fromUserId),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 36),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}

class _Missing extends StatelessWidget {
  const _Missing({required this.text});
  final String text;

  @override
  Widget build(BuildContext context) => Center(
        child: Text(
          text,
          style: const TextStyle(
            fontSize: 22,
            fontWeight: FontWeight.w700,
            color: AppTokens.ink,
          ),
        ),
      );
}

/// Two rings (240 and 184 dp, 25% and 45% ink) around a 128 dp avatar with a white 5 dp border.
/// The rings swell and fade on a 1.2 s loop unless the system asks for reduced motion.
class _Rings extends StatelessWidget {
  const _Rings({
    required this.pulse,
    required this.animating,
    required this.initial,
    required this.avatarIndex,
  });

  final Animation<double> pulse;
  final bool animating;
  final String initial;
  final int avatarIndex;

  @override
  Widget build(BuildContext context) {
    final colors = AppTokens.avatars[avatarIndex % AppTokens.avatars.length];
    Widget ring(double size, double alpha) => Container(
          width: size,
          height: size,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            border: Border.all(
              width: 4,
              color: AppTokens.ink.withValues(alpha: alpha),
            ),
          ),
        );
    final rings = SizedBox(
      width: 240,
      height: 240,
      child: Stack(
        alignment: Alignment.center,
        children: [ring(240, .25), ring(184, .45)],
      ),
    );
    return SizedBox(
      width: 240,
      height: 240,
      child: Stack(
        alignment: Alignment.center,
        children: [
          animating
              ? AnimatedBuilder(
                  key: const Key('incoming-pulse-animating'),
                  animation: pulse,
                  builder: (_, child) => Transform.scale(
                    scale: 1 + .06 * Curves.easeInOut.transform(pulse.value),
                    child: Opacity(
                      opacity:
                          1 - .35 * Curves.easeInOut.transform(pulse.value),
                      child: child,
                    ),
                  ),
                  child: rings,
                )
              : KeyedSubtree(
                  key: const Key('incoming-pulse-static'),
                  child: rings,
                ),
          Container(
            width: 128,
            height: 128,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: colors.bg,
              border: Border.all(color: AppTokens.white, width: 5),
            ),
            child: Text(
              initial,
              style: TextStyle(
                fontSize: 60,
                fontWeight: FontWeight.w700,
                color: colors.fg,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _SpeakingChip extends StatelessWidget {
  const _SpeakingChip({required this.text});
  final String text;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 10),
        decoration: BoxDecoration(
          color: AppTokens.white,
          borderRadius: BorderRadius.circular(20),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(
              Icons.volume_up_outlined,
              size: 24,
              color: AppTokens.ink,
            ),
            const SizedBox(width: 8),
            Flexible(
              child: Text(
                text,
                style: const TextStyle(
                  fontSize: 17,
                  fontWeight: FontWeight.w600,
                  color: AppTokens.ink,
                ),
              ),
            ),
          ],
        ),
      );
}

/// Full pill button: green filled "আসছি" or an ink-outlined reply.
class _Pill extends StatelessWidget {
  const _Pill({
    super.key,
    required this.label,
    required this.height,
    required this.fontSize,
    required this.onTap,
    this.filled = false,
    this.icon,
    this.iconSize = 24,
  });

  final String label;
  final double height;
  final double fontSize;
  final bool filled;
  final IconData? icon;
  final double iconSize;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final fg = filled ? AppTokens.white : AppTokens.ink;
    return Semantics(
      button: true,
      label: label,
      excludeSemantics: true,
      child: Material(
        color: filled ? AppTokens.green : Colors.transparent,
        shape: StadiumBorder(
          side: filled
              ? BorderSide.none
              : const BorderSide(color: AppTokens.ink, width: 3),
        ),
        child: InkWell(
          customBorder: const StadiumBorder(),
          onTap: onTap,
          child: SizedBox(
            height: height,
            width: double.infinity,
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                if (icon != null) ...[
                  Icon(icon, size: iconSize, color: fg),
                  SizedBox(width: filled ? 10 : 6),
                ],
                Flexible(
                  child: Text(
                    label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: fontSize,
                      fontWeight: FontWeight.w700,
                      color: fg,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
