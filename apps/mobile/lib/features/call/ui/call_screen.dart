import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart'
    show RTCVideoView, RTCVideoViewObjectFit;
import 'package:go_router/go_router.dart';

import '../../../app/redirects.dart';
import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money_format.dart' show toBanglaDigits;
import '../../../core/rtc/call_engine.dart';
import '../../../core/theme/tokens.dart';
import '../../../domain/models/member.dart';
import '../../family/state/family_providers.dart';
import '../state/call_providers.dart';
import '../widgets/call_controls.dart';
import '../widgets/participant_chip.dart';
import '../widgets/quality_badge.dart';
import 'incoming_call_screen.dart';

/// Screen 5 (T-MOB-69, FR-VIDEO-01, -04, -05, -08; board VideoCall.dc.html). Route
/// `/call/:callId`: the call board while connecting or connected, the full-screen
/// [IncomingCallScreen] while the phone rings for an incoming call.
class CallScreen extends ConsumerWidget {
  const CallScreen({super.key, required this.callId});

  final String callId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(callSessionProvider);
    if (session == null || session.state.callId != callId) {
      return const _Gone();
    }
    return StreamBuilder<CallSessionState>(
      stream: session.states,
      initialData: session.state,
      builder: (context, snap) {
        final s = snap.data ?? session.state;
        if (s.phase == CallPhase.incoming) {
          return IncomingCallScreen(session: session);
        }
        return _ActiveCall(session: session);
      },
    );
  }
}

class _Gone extends StatefulWidget {
  const _Gone();

  @override
  State<_Gone> createState() => _GoneState();
}

class _GoneState extends State<_Gone> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => leaveCall(context));
  }

  @override
  Widget build(BuildContext context) =>
      const Scaffold(backgroundColor: AppTokens.callBg);
}

/// Closes the call route (or goes home when it is the only page).
void leaveCall(BuildContext context) {
  if (!context.mounted) return;
  if (Navigator.of(context).canPop()) {
    Navigator.of(context).pop();
  } else {
    GoRouter.maybeOf(context)?.go(Routes.home);
  }
}

class _ActiveCall extends ConsumerStatefulWidget {
  const _ActiveCall({required this.session});
  final CallSession session;

  @override
  ConsumerState<_ActiveCall> createState() => _ActiveCallState();
}

class _ActiveCallState extends ConsumerState<_ActiveCall> {
  late final WakelockService _wakelock = ref.read(wakelockProvider);
  StreamSubscription<CallSessionState>? _states;
  StreamSubscription<CallQuality>? _qualitySub;
  StreamSubscription<CallEngineEvent>? _eventsSub;
  Timer? _ticker;
  CallQuality _quality =
      const CallQuality(level: QualityLevel.good, mode: CallMode.video360);
  late CallSessionState _state = widget.session.state;
  bool _micOn = true;
  late bool _cameraOn = _state.video;
  bool _speaker = false;
  bool _remoteVideo = false;
  int _seconds = 0;
  bool _left = false;

  @override
  void initState() {
    super.initState();
    unawaited(_wakelock.enable());
    _states = widget.session.states.listen(_onState);
    _attach();
    _onState(_state);
  }

  void _attach() {
    if (_qualitySub != null || widget.session.engines.isEmpty) return;
    _qualitySub = widget.session.quality.listen((q) {
      if (mounted) setState(() => _quality = q);
    });
    _eventsSub = widget.session.engines.values.first.events.listen((e) {
      if (e is RemoteTrackAdded && e.kind == 'video' && mounted) {
        setState(() => _remoteVideo = true);
      }
    });
  }

  void _onState(CallSessionState s) {
    if (!mounted) return;
    _attach();
    setState(() => _state = s);
    if (s.phase == CallPhase.connected) {
      _ticker ??= Timer.periodic(const Duration(seconds: 1), (_) {
        if (mounted) setState(() => _seconds++);
      });
    }
    if (s.phase == CallPhase.ended) {
      _ticker?.cancel();
      _ticker = null;
      if (s.endReason != CallEndReason.busy && !_left) {
        _left = true;
        WidgetsBinding.instance.addPostFrameCallback((_) => leaveCall(context));
      }
    }
  }

  @override
  void dispose() {
    _ticker?.cancel();
    unawaited(_states?.cancel());
    unawaited(_qualitySub?.cancel());
    unawaited(_eventsSub?.cancel());
    unawaited(_wakelock.disable());
    super.dispose();
  }

  String get _duration {
    final m = (_seconds ~/ 60).toString().padLeft(2, '0');
    final s = (_seconds % 60).toString().padLeft(2, '0');
    return toBanglaDigits('$m:$s');
  }

  String? get _peerId => _state.peers.isEmpty ? null : _state.peers.keys.first;

  Future<void> _toggleMic() async {
    setState(() => _micOn = !_micOn);
    await widget.session.setMicEnabled(_micOn);
  }

  Future<void> _toggleCamera() async {
    setState(() => _cameraOn = !_cameraOn);
    await widget.session.setCameraEnabled(_cameraOn);
  }

  Future<void> _toggleSpeaker() async {
    setState(() => _speaker = !_speaker);
    await ref.read(audioRouteProvider).setSpeaker(_speaker);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final members = ref.watch(membersProvider).valueOrNull ?? const <Member>[];
    Member? member(String id) =>
        members.where((m) => m.userId == id).firstOrNull;
    final peer = _peerId == null ? null : member(_peerId!);
    final name = peer?.name ?? '';
    final up = _state.phase == CallPhase.connected ||
        _state.phase == CallPhase.reconnecting;

    if (_state.phase == CallPhase.ended &&
        _state.endReason == CallEndReason.busy) {
      return _Busy(
        name: name,
        onBuzz: () {
          final router = GoRouter.maybeOf(context);
          if (router != null && _peerId != null) {
            unawaited(router.pushReplacement('/buzz?to=$_peerId'));
          } else {
            leaveCall(context);
          }
        },
        onClose: () => leaveCall(context),
      );
    }

    final sub = !up
        ? (_state.phase == CallPhase.outgoing
            ? l10n.call_ringing
            : l10n.call_connecting)
        : (peer?.place != null && peer!.place!.isNotEmpty
            ? l10n.call_with_place(peer.place!, _duration)
            : _duration);
    final colors =
        AppTokens.avatars[(peer?.avatarIndex ?? 0) % AppTokens.avatars.length];
    final showRemote = _remoteVideo &&
        up &&
        _quality.mode != CallMode.audioOnly &&
        widget.session.engines.isNotEmpty;

    return Scaffold(
      backgroundColor: AppTokens.callBg,
      body: DefaultTextStyle.merge(
        style: const TextStyle(color: AppTokens.white),
        child: SafeArea(
          child: Padding(
            padding: const EdgeInsets.only(top: 28),
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 20),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              name,
                              key: const Key('call-name'),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontSize: 24,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            Text(
                              sub,
                              key: const Key('call-sub'),
                              style: const TextStyle(
                                fontSize: 15,
                                color: Color(0xFFE6DCCB),
                              ),
                            ),
                          ],
                        ),
                      ),
                      QualityBadge(
                        quality: _quality,
                        connecting: up
                            ? null
                            : (_state.phase == CallPhase.outgoing
                                ? l10n.call_ringing
                                : l10n.call_connecting),
                      ),
                    ],
                  ),
                ),
                Container(
                  key: const Key('call-remote'),
                  margin: const EdgeInsets.fromLTRB(16, 16, 16, 0),
                  height: 430,
                  clipBehavior: Clip.antiAlias,
                  decoration: BoxDecoration(
                    color: const Color(0xFF173F6B),
                    borderRadius: BorderRadius.circular(28),
                  ),
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      if (showRemote)
                        RTCVideoView(
                          widget.session.engines.values.first.remote,
                          objectFit:
                              RTCVideoViewObjectFit.RTCVideoViewObjectFitCover,
                        )
                      else
                        Center(
                          child: Container(
                            key: const Key('call-avatar'),
                            width: 120,
                            height: 120,
                            alignment: Alignment.center,
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              color: colors.bg,
                            ),
                            child: Text(
                              name.isEmpty
                                  ? ''
                                  : String.fromCharCodes(name.runes.take(1)),
                              style: TextStyle(
                                fontSize: 56,
                                fontWeight: FontWeight.w700,
                                color: colors.fg,
                              ),
                            ),
                          ),
                        ),
                      Positioned(
                        left: 14,
                        bottom: 14,
                        child: _SpeakerChip(
                          on: _speaker,
                          onTap: _toggleSpeaker,
                        ),
                      ),
                      Positioned(
                        right: 14,
                        bottom: 14,
                        child: _SelfTile(
                          label: l10n.call_self,
                          session: widget.session,
                          showVideo: _cameraOn && _state.video,
                        ),
                      ),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 14, 16, 0),
                  child: Row(
                    children: [
                      for (final entry in _state.peers.entries.skip(1)) ...[
                        Expanded(
                          child: ParticipantChip(
                            name: member(entry.key)?.name ?? '',
                            avatarIndex: member(entry.key)?.avatarIndex ?? 0,
                            text: entry.value == CallPhase.connected
                                ? l10n.call_peer_joined(
                                    member(entry.key)?.name ?? '',
                                  )
                                : l10n.call_peer_joining(
                                    member(entry.key)?.name ?? '',
                                  ),
                          ),
                        ),
                        const SizedBox(width: 8),
                      ],
                    ],
                  ),
                ),
                const Spacer(),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 32),
                  child: CallControls(
                    micOn: _micOn,
                    cameraOn: _cameraOn,
                    onMic: _toggleMic,
                    onCamera: _toggleCamera,
                    onEnd: () => unawaited(widget.session.hangUp()),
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

/// 96 x 128 self preview, radius 18, 3 dp white border.
class _SelfTile extends StatelessWidget {
  const _SelfTile({
    required this.label,
    required this.session,
    required this.showVideo,
  });

  final String label;
  final CallSession session;
  final bool showVideo;

  @override
  Widget build(BuildContext context) {
    final engines = session.engines;
    return Container(
      key: const Key('call-self'),
      width: 96,
      height: 128,
      clipBehavior: Clip.antiAlias,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: const Color(0xFF4A2670),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: AppTokens.white, width: 3),
      ),
      child: Stack(
        fit: StackFit.expand,
        alignment: Alignment.center,
        children: [
          if (showVideo && engines.isNotEmpty)
            RTCVideoView(
              engines.values.first.local,
              mirror: true,
              objectFit: RTCVideoViewObjectFit.RTCVideoViewObjectFitCover,
            ),
          Align(
            alignment: showVideo ? Alignment.bottomCenter : Alignment.center,
            child: Padding(
              padding: EdgeInsets.only(bottom: showVideo ? 6 : 0),
              child: Text(
                label,
                style: const TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.w600,
                  shadows: [Shadow(blurRadius: 4)],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// 56 dp "স্পিকার" chip: earpiece or loudspeaker.
class _SpeakerChip extends StatelessWidget {
  const _SpeakerChip({required this.on, required this.onTap});
  final bool on;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final label = context.l10n.call_speaker;
    return Semantics(
      button: true,
      toggled: on,
      label: label,
      excludeSemantics: true,
      child: Material(
        key: const Key('call-speaker'),
        color: on ? AppTokens.white : const Color(0xFF3A3228),
        shape: const StadiumBorder(),
        child: InkWell(
          customBorder: const StadiumBorder(),
          onTap: onTap,
          child: SizedBox(
            height: 56,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    on ? Icons.volume_up : Icons.volume_down_outlined,
                    size: 24,
                    color: on ? AppTokens.ink : AppTokens.white,
                  ),
                  const SizedBox(width: 6),
                  Text(
                    label,
                    style: TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w600,
                      color: on ? AppTokens.ink : AppTokens.white,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The callee is in another call: "ব্যস্ত আছেন" and a buzz instead (FR-VIDEO-08).
class _Busy extends StatelessWidget {
  const _Busy({
    required this.name,
    required this.onBuzz,
    required this.onClose,
  });

  final String name;
  final VoidCallback onBuzz;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Scaffold(
      backgroundColor: AppTokens.callBg,
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 24),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Text(
                name,
                style: const TextStyle(
                  fontSize: 24,
                  fontWeight: FontWeight.w700,
                  color: AppTokens.white,
                ),
              ),
              const SizedBox(height: 8),
              Text(
                l10n.call_busy,
                key: const Key('call-busy'),
                style: const TextStyle(
                  fontSize: 32,
                  fontWeight: FontWeight.w700,
                  color: AppTokens.white,
                ),
              ),
              const SizedBox(height: 32),
              SizedBox(
                width: double.infinity,
                height: 72,
                child: FilledButton(
                  key: const Key('call-busy-buzz'),
                  style: FilledButton.styleFrom(
                    backgroundColor: AppTokens.amber,
                    foregroundColor: AppTokens.ink,
                    shape: const StadiumBorder(),
                    textStyle: const TextStyle(
                      fontSize: 22,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  onPressed: onBuzz,
                  child: Text(l10n.call_busy_buzz),
                ),
              ),
              const SizedBox(height: 12),
              SizedBox(
                width: double.infinity,
                height: 56,
                child: TextButton(
                  key: const Key('call-busy-close'),
                  style: TextButton.styleFrom(
                    foregroundColor: AppTokens.white,
                    textStyle: const TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  onPressed: onClose,
                  child: Text(l10n.call_busy_close),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
