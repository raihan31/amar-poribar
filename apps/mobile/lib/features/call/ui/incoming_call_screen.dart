import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/theme/tokens.dart';
import '../../../core/vibration/vibration_engine.dart';
import '../../../domain/models/member.dart';
import '../../family/state/family_providers.dart';
import '../state/call_providers.dart';
import '../widgets/call_controls.dart';

/// Full-screen incoming call (T-MOB-69, FR-VIDEO-01): the phone vibrates `[0, 800, 400, 800]`
/// on repeat until answered, declined, cancelled or [callRingTimeout] (45 s, then missed).
class IncomingCallScreen extends ConsumerStatefulWidget {
  const IncomingCallScreen({super.key, required this.session});

  final CallSession session;

  @override
  ConsumerState<IncomingCallScreen> createState() => _IncomingCallScreenState();
}

class _IncomingCallScreenState extends ConsumerState<IncomingCallScreen> {
  late final VibrationEngine _vibration = ref.read(vibrationEngineProvider);
  Timer? _timeout;

  @override
  void initState() {
    super.initState();
    unawaited(_vibration.ring());
    _timeout = Timer(callRingTimeout, () {
      unawaited(_vibration.cancel());
      unawaited(widget.session.ringTimeout());
    });
  }

  @override
  void dispose() {
    _timeout?.cancel();
    unawaited(_vibration.cancel());
    super.dispose();
  }

  void _stop() {
    _timeout?.cancel();
    unawaited(_vibration.cancel());
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final members = ref.watch(membersProvider).valueOrNull ?? const <Member>[];
    final from = widget.session.state.peers.keys.firstOrNull;
    final caller = members.where((m) => m.userId == from).firstOrNull;
    final name = caller?.name ?? '';
    final video = widget.session.state.video;
    final colors = AppTokens
        .avatars[(caller?.avatarIndex ?? 0) % AppTokens.avatars.length];

    return Scaffold(
      backgroundColor: AppTokens.callBg,
      body: DefaultTextStyle.merge(
        style: const TextStyle(color: AppTokens.white),
        child: SafeArea(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 24),
            child: Column(
              children: [
                const SizedBox(height: 72),
                Container(
                  key: const Key('incoming-call-avatar'),
                  width: 128,
                  height: 128,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: colors.bg,
                    border: Border.all(color: AppTokens.white, width: 5),
                  ),
                  child: Text(
                    name.isEmpty
                        ? ''
                        : String.fromCharCodes(name.runes.take(1)),
                    style: TextStyle(
                      fontSize: 60,
                      fontWeight: FontWeight.w700,
                      color: colors.fg,
                    ),
                  ),
                ),
                const SizedBox(height: 24),
                Text(
                  name,
                  style: const TextStyle(
                    fontSize: 32,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  video
                      ? l10n.call_incoming_from(name)
                      : l10n.call_incoming_audio_from(name),
                  key: const Key('incoming-call-title'),
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    fontSize: 20,
                    color: Color(0xFFE6DCCB),
                  ),
                ),
                const Spacer(),
                Row(
                  children: [
                    Expanded(
                      child: CallDisc(
                        discKey: const Key('incoming-call-decline'),
                        size: 88,
                        color: AppTokens.danger,
                        icon: Icons.call_end,
                        label: l10n.call_decline,
                        bold: true,
                        onTap: () {
                          _stop();
                          unawaited(widget.session.reject());
                        },
                      ),
                    ),
                    Expanded(
                      child: CallDisc(
                        discKey: const Key('incoming-call-accept'),
                        size: 88,
                        color: AppTokens.statusOk,
                        icon: video ? Icons.videocam : Icons.call,
                        label: l10n.call_accept,
                        bold: true,
                        onTap: () {
                          _stop();
                          unawaited(widget.session.accept());
                        },
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 48),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
