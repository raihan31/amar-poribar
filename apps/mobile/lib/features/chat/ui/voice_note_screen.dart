import 'dart:async';
import 'dart:io';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/audio/recorder_service.dart';
import '../../../core/audio/voice_player.dart';
import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/permissions/permission_gate.dart';
import '../../../core/theme/tokens.dart';
import '../data/media_uploader.dart' show voiceMaxBytes, voiceMaxDurationMs;
import '../data/voice_consent.dart';
import '../state/chat_providers.dart';
import '../widgets/chat_palette.dart';
import 'chat_format.dart';

enum _Phase { consent, starting, recording, review, tooBig, failed }

/// Record, review and send a voice note of up to 60 s (FR-VNOTE-01, -02, -04; AC-20, AC-21;
/// T-MOB-45). Board: VoiceNote.dc.html. Route `/voice-note/:conversationId`.
///
/// Nothing is recorded before the first-use notice is accepted and the microphone allowed. The
/// recording stops by itself at 60 s. After stopping, the note is checked on the phone (at most
/// 60 000 ms and 600 000 bytes, with 1 s of slack on the length the encoder reports) before it
/// can be sent; "পাঠান" queues it in the outbox, which uploads it.
class VoiceNoteScreen extends ConsumerStatefulWidget {
  const VoiceNoteScreen({
    super.key,
    required this.conversationId,
    this.previewElapsedMs,
    this.previewLevels = const [],
  });

  final String conversationId;

  /// Golden and previews only: shows the recording state frozen at this time, with these
  /// levels, without a recorder or timers.
  final int? previewElapsedMs;
  final List<double> previewLevels;

  /// Time per waveform bar and how many bars show recorded sound, then grey dots for the rest.
  static const slotMs = 800;
  static const liveBars = 15;
  static const restBars = 6;

  @override
  ConsumerState<VoiceNoteScreen> createState() => _VoiceNoteScreenState();
}

class _VoiceNoteScreenState extends ConsumerState<VoiceNoteScreen> {
  static const _tick = Duration(milliseconds: 100);

  var _phase = _Phase.consent;
  var _elapsedMs = 0;
  var _durationMs = 0;
  final List<double> _slots = [];
  double _slotPeak = 0;
  Timer? _timer;
  StreamSubscription<double>? _levels;
  String? _path;
  var _handedOver = false;
  var _disposed = false;
  var _stopping = false;

  RecorderService? _recorder;

  bool get _preview => widget.previewElapsedMs != null;

  @override
  void initState() {
    super.initState();
    if (_preview) {
      _phase = _Phase.recording;
      _elapsedMs = widget.previewElapsedMs!;
      _slots.addAll(widget.previewLevels);
    } else {
      unawaited(_begin());
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _timer?.cancel();
    unawaited(_levels?.cancel());
    if (_phase == _Phase.recording) unawaited(_recorder?.stop());
    unawaited(_playerOrNull?.pause());
    if (!_handedOver) _deleteFile();
    super.dispose();
  }

  VoicePlayer? get _playerOrNull {
    try {
      return ref.read(voicePlayerProvider);
    } catch (_) {
      return null;
    }
  }

  void _deleteFile() {
    final p = _path;
    _path = null;
    if (p == null) return;
    try {
      final f = File(p);
      if (f.existsSync()) f.deleteSync();
    } catch (_) {}
  }

  /// First use: the notice first; no recording starts before it is accepted.
  Future<void> _begin() async {
    final consent = ref.read(voiceConsentProvider);
    final done = await consent.accepted();
    if (_disposed) return;
    if (done) {
      await _record();
    } else {
      setState(() => _phase = _Phase.consent);
    }
  }

  Future<void> _accept() async {
    final lang = Localizations.localeOf(context).languageCode;
    await ref.read(voiceConsentProvider).accept(lang);
    if (_disposed) return;
    await _record();
  }

  Future<void> _record() async {
    setState(() => _phase = _Phase.starting);
    final result = await ref
        .read(permissionGateProvider)
        .ensure(PermissionKind.microphone, context);
    if (_disposed) return;
    if (!result.isGranted) {
      // FR-VNOTE-01: no microphone, no recording; the chat stays text only.
      if (mounted) unawaited(Navigator.of(context).maybePop());
      return;
    }
    final RecorderService recorder = ref.read(recorderServiceProvider);
    _recorder = recorder;
    try {
      _deleteFile();
      final path = _path = await ref.read(voiceTempPathProvider)();
      await recorder.start(path);
    } catch (_) {
      if (!_disposed) setState(() => _phase = _Phase.failed);
      return;
    }
    if (_disposed) return;
    _elapsedMs = 0;
    _slots.clear();
    _slotPeak = 0;
    _levels = recorder.amplitude.listen(
      (v) => setState(() => _slotPeak = math.max(_slotPeak, v.clamp(0.0, 1.0))),
      onError: (Object _) {},
    );
    _timer = Timer.periodic(_tick, (_) => _onTick());
    setState(() => _phase = _Phase.recording);
  }

  void _onTick() {
    if (_phase != _Phase.recording) return;
    setState(() {
      _elapsedMs += _tick.inMilliseconds;
      if (_elapsedMs % VoiceNoteScreen.slotMs == 0) {
        _slots.add(_slotPeak);
        _slotPeak = 0;
      }
    });
    if (_elapsedMs >= voiceMaxDurationMs) unawaited(_stop());
  }

  /// Stops, then checks the file before anything can be sent (AC-21).
  Future<void> _stop() async {
    if (_phase != _Phase.recording || _stopping) return;
    _stopping = true;
    _timer?.cancel();
    unawaited(_levels?.cancel());
    final recorder = _recorder!;
    try {
      await recorder.stop();
      final path = _path;
      final file = path == null ? null : File(path);
      final bytes = file != null && file.existsSync() ? file.lengthSync() : 0;
      var duration = path == null ? 0 : await recorder.durationMs(path);
      if (duration <= 0) duration = _elapsedMs;
      if (_disposed) return;
      if (bytes <= 0) {
        _deleteFile();
        setState(() => _phase = _Phase.failed);
      } else if (bytes > voiceMaxBytes ||
          duration > voiceMaxDurationMs + 1000) {
        _deleteFile();
        setState(() => _phase = _Phase.tooBig);
      } else {
        if (_slotPeak > 0) _slots.add(_slotPeak);
        setState(() {
          _durationMs = math.min(duration, voiceMaxDurationMs);
          _phase = _Phase.review;
        });
      }
    } catch (_) {
      if (!_disposed) setState(() => _phase = _Phase.failed);
    } finally {
      _stopping = false;
    }
  }

  void _discard() {
    _timer?.cancel();
    unawaited(_levels?.cancel());
    if (_phase == _Phase.recording) unawaited(_recorder?.stop());
    _deleteFile();
    if (mounted) unawaited(Navigator.of(context).maybePop());
  }

  Future<void> _again() async {
    unawaited(_playerOrNull?.pause());
    _deleteFile();
    await _record();
  }

  Future<void> _send() async {
    final path = _path;
    if (path == null) return;
    _handedOver = true; // the outbox deletes it after the upload is confirmed
    await ref
        .read(chatRepositoryProvider)
        .sendVoice(widget.conversationId, File(path), _durationMs);
    if (mounted) unawaited(Navigator.of(context).maybePop());
  }

  Future<void> _togglePlay() async {
    final path = _path;
    final player = _playerOrNull;
    if (path == null || player == null) return;
    final uri = File(path).uri;
    if (player.state.source == uri && player.state.isPlaying) {
      await player.pause();
    } else {
      await player.playFile(File(path));
    }
  }

  /// The bars to draw: the last [VoiceNoteScreen.liveBars] slots, the one in progress last.
  List<double> get _bars {
    final all = [..._slots, if (_phase == _Phase.recording) _slotPeak];
    return all.length <= VoiceNoteScreen.liveBars
        ? all
        : all.sublist(all.length - VoiceNoteScreen.liveBars);
  }

  @override
  Widget build(BuildContext context) {
    final p = ChatPalette.of(context);
    final l10n = context.l10n;
    final style = ref.watch(numeralStyleProvider);
    final recording = _phase == _Phase.recording;
    final shownMs = _phase == _Phase.review ? _durationMs : _elapsedMs;

    return Scaffold(
      backgroundColor: p.bg,
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 0),
              child: Row(
                children: [
                  IconButton(
                    tooltip: l10n.chat_back,
                    constraints:
                        const BoxConstraints.tightFor(width: 56, height: 56),
                    icon: Icon(Icons.chevron_left, size: 36, color: p.ink),
                    onPressed: _discard,
                  ),
                  Expanded(
                    child: Text(
                      l10n.chat_voice_title,
                      style: TextStyle(
                        fontSize: 26,
                        fontWeight: FontWeight.w700,
                        color: p.ink,
                      ),
                    ),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 20),
              child: Text(
                l10n.chat_voice_subtitle,
                style: TextStyle(fontSize: 16, color: p.muted),
              ),
            ),
            if (_phase == _Phase.consent)
              _ConsentCard(onAccept: _accept)
            else ...[
              Container(
                margin: const EdgeInsets.fromLTRB(20, 36, 20, 0),
                padding:
                    const EdgeInsets.symmetric(horizontal: 20, vertical: 28),
                decoration: BoxDecoration(
                  color: p.header,
                  border: Border.all(color: p.border),
                  borderRadius: BorderRadius.circular(28),
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (recording || _phase == _Phase.starting)
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Container(
                            width: 14,
                            height: 14,
                            decoration: const BoxDecoration(
                              color: AppTokens.danger,
                              shape: BoxShape.circle,
                            ),
                          ),
                          const SizedBox(width: 8),
                          Text(
                            l10n.chat_voice_recording,
                            style: const TextStyle(
                              fontSize: 18,
                              fontWeight: FontWeight.w700,
                              color: AppTokens.danger,
                            ),
                          ),
                        ],
                      )
                    else if (_phase == _Phase.review)
                      Text(
                        l10n.chat_voice_reviewing,
                        style: TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w700,
                          color: p.ink,
                        ),
                      )
                    else
                      Text(
                        _phase == _Phase.tooBig
                            ? l10n.chat_voice_tooBig
                            : l10n.chat_voice_startFailed,
                        key: const ValueKey('voice-error'),
                        style: const TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w700,
                          color: AppTokens.danger,
                        ),
                      ),
                    const SizedBox(height: 14),
                    Text(
                      chatDuration((shownMs ~/ 1000) * 1000, style),
                      key: const ValueKey('voice-timer'),
                      style: const TextStyle(
                        fontSize: 56,
                        fontWeight: FontWeight.w700,
                        letterSpacing: 1,
                      ),
                    ),
                    const SizedBox(height: 14),
                    _Bars(
                      levels: _bars,
                      restDots: recording
                          ? (VoiceNoteScreen.restBars *
                                  (1 - _elapsedMs / voiceMaxDurationMs))
                              .ceil()
                              .clamp(0, VoiceNoteScreen.restBars)
                          : 0,
                      green: p.green,
                      rest: AppTokens.switchOff,
                    ),
                    const SizedBox(height: 14),
                    if (_phase == _Phase.review)
                      StreamBuilder<VoicePlaybackState>(
                        stream: _playerOrNull?.stateStream,
                        initialData: _playerOrNull?.state,
                        builder: (context, snap) {
                          final playing = snap.data?.isPlaying ?? false;
                          return Semantics(
                            button: true,
                            label: playing
                                ? l10n.chat_pauseMedia
                                : l10n.chat_playVoice,
                            excludeSemantics: true,
                            onTap: _togglePlay,
                            child: Material(
                              color: p.green,
                              shape: const CircleBorder(),
                              child: InkWell(
                                key: const ValueKey('voice-play'),
                                customBorder: const CircleBorder(),
                                onTap: _togglePlay,
                                child: SizedBox(
                                  width: 72,
                                  height: 72,
                                  child: Icon(
                                    playing ? Icons.pause : Icons.play_arrow,
                                    size: 40,
                                    color: p.onGreen,
                                  ),
                                ),
                              ),
                            ),
                          );
                        },
                      )
                    else if (recording || _phase == _Phase.starting)
                      Text(
                        l10n.chat_voice_prompt,
                        textAlign: TextAlign.center,
                        style: TextStyle(fontSize: 16, color: p.muted),
                      ),
                  ],
                ),
              ),
              Container(
                margin: const EdgeInsets.fromLTRB(20, 18, 20, 0),
                padding:
                    const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                decoration: BoxDecoration(
                  color: p.greenTint,
                  borderRadius: BorderRadius.circular(20),
                ),
                child: Row(
                  children: [
                    Icon(
                      Icons.volume_up_outlined,
                      size: 28,
                      color: p.onGreenTint,
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        l10n.chat_voice_info,
                        style:
                            TextStyle(fontSize: 16, height: 1.4, color: p.ink),
                      ),
                    ),
                  ],
                ),
              ),
            ],
            const Spacer(),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 32),
              child: switch (_phase) {
                _Phase.consent || _Phase.starting => const SizedBox.shrink(),
                _Phase.recording => _Actions(
                    left: _RoundOutline(
                      label: l10n.chat_voice_discard,
                      icon: Icons.close,
                      onTap: _discard,
                    ),
                    right: _Pill(
                      key: const ValueKey('voice-stop'),
                      label: l10n.chat_voice_stop,
                      icon: Icons.check,
                      onTap: _stop,
                    ),
                  ),
                _Phase.review => _Actions(
                    left: _RoundOutline(
                      label: l10n.chat_voice_discard,
                      icon: Icons.close,
                      onTap: _discard,
                    ),
                    right: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        _Pill(
                          key: const ValueKey('voice-send'),
                          label: l10n.chat_voice_send,
                          icon: Icons.send,
                          onTap: _send,
                        ),
                        const SizedBox(height: 10),
                        TextButton(
                          key: const ValueKey('voice-again'),
                          style: TextButton.styleFrom(
                            minimumSize: const Size.fromHeight(48),
                          ),
                          onPressed: _again,
                          child: Text(
                            l10n.chat_voice_again,
                            style: const TextStyle(
                              fontSize: 18,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                _Phase.tooBig || _Phase.failed => _Actions(
                    left: _RoundOutline(
                      label: l10n.chat_voice_discard,
                      icon: Icons.close,
                      onTap: _discard,
                    ),
                    right: _Pill(
                      key: const ValueKey('voice-again'),
                      label: l10n.chat_voice_again,
                      icon: Icons.mic,
                      onTap: _again,
                    ),
                  ),
              },
            ),
          ],
        ),
      ),
    );
  }
}

class _ConsentCard extends StatelessWidget {
  const _ConsentCard({required this.onAccept});

  final VoidCallback onAccept;

  @override
  Widget build(BuildContext context) {
    final p = ChatPalette.of(context);
    final l10n = context.l10n;
    return Container(
      key: const ValueKey('voice-consent'),
      margin: const EdgeInsets.fromLTRB(20, 36, 20, 0),
      padding: const EdgeInsets.all(24),
      decoration: BoxDecoration(
        color: p.header,
        border: Border.all(color: p.border),
        borderRadius: BorderRadius.circular(28),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Icon(Icons.mic, size: 40, color: p.green),
          const SizedBox(height: 14),
          Text(
            l10n.chat_voice_consent,
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 20, height: 1.4, color: p.ink),
          ),
          const SizedBox(height: 20),
          FilledButton(
            key: const ValueKey('voice-consent-ok'),
            style: FilledButton.styleFrom(
              backgroundColor: p.green,
              foregroundColor: p.onGreen,
              minimumSize: const Size.fromHeight(AppTokens.simplePrimaryMin),
              shape: const StadiumBorder(),
              textStyle:
                  const TextStyle(fontSize: 22, fontWeight: FontWeight.w700),
            ),
            onPressed: onAccept,
            child: Text(l10n.chat_voice_consentOk),
          ),
        ],
      ),
    );
  }
}

class _Bars extends StatelessWidget {
  const _Bars({
    required this.levels,
    required this.restDots,
    required this.green,
    required this.rest,
  });

  final List<double> levels;
  final int restDots;
  final Color green;
  final Color rest;

  static const _box = 64.0;

  @override
  Widget build(BuildContext context) {
    Widget bar(Key? key, double h, Color c) => Padding(
          padding: const EdgeInsets.symmetric(horizontal: 4),
          child: Container(
            key: key,
            width: 6,
            height: h,
            decoration: BoxDecoration(
              color: c,
              borderRadius: BorderRadius.circular(3),
            ),
          ),
        );
    return ExcludeSemantics(
      child: SizedBox(
        height: _box,
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            for (var i = 0; i < levels.length; i++)
              bar(
                ValueKey('voice-bar-$i'),
                6 + levels[i].clamp(0.0, 1.0) * (_box - 6),
                green,
              ),
            for (var i = 0; i < restDots; i++) bar(null, 6, rest),
          ],
        ),
      ),
    );
  }
}

class _Actions extends StatelessWidget {
  const _Actions({required this.left, required this.right});

  final Widget left;
  final Widget right;

  @override
  Widget build(BuildContext context) => Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          SizedBox(width: 96, child: left),
          const SizedBox(width: 14),
          Expanded(child: right),
        ],
      );
}

class _RoundOutline extends StatelessWidget {
  const _RoundOutline({
    required this.label,
    required this.icon,
    required this.onTap,
  });

  final String label;
  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Semantics(
        button: true,
        label: label,
        excludeSemantics: true,
        onTap: onTap,
        child: Material(
          color: ChatPalette.of(context).header,
          shape: const CircleBorder(
            side: BorderSide(color: AppTokens.danger, width: 3),
          ),
          child: InkWell(
            key: const ValueKey('voice-discard'),
            customBorder: const CircleBorder(),
            onTap: onTap,
            child: SizedBox(
              width: 96,
              height: 96,
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(icon, size: 28, color: AppTokens.danger),
                  const SizedBox(height: 2),
                  Text(
                    label,
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                      color: AppTokens.danger,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
}

class _Pill extends StatelessWidget {
  const _Pill({
    super.key,
    required this.label,
    required this.icon,
    required this.onTap,
  });

  final String label;
  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = ChatPalette.of(context);
    return Semantics(
      button: true,
      label: label,
      excludeSemantics: true,
      onTap: onTap,
      child: Material(
        color: p.green,
        borderRadius: BorderRadius.circular(48),
        child: InkWell(
          borderRadius: BorderRadius.circular(48),
          onTap: onTap,
          child: SizedBox(
            height: 96,
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Icon(icon, size: 34, color: p.onGreen),
                const SizedBox(width: 10),
                Flexible(
                  child: Text(
                    label,
                    style: TextStyle(
                      fontSize: 24,
                      fontWeight: FontWeight.w700,
                      color: p.onGreen,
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
