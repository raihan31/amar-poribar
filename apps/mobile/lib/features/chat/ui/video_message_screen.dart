import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/permissions/permission_gate.dart';
import '../../../core/theme/tokens.dart';
import '../../../core/video/video_compressor.dart';
import '../../../core/video/video_recorder.dart';
import '../state/chat_providers.dart';
import '../widgets/chat_palette.dart';
import 'chat_format.dart';

enum _Phase { starting, ready, recording, processing, review, tooBig, failed }

/// Record, review and send a video message of up to 30 s (FR-VMSG-01, NFR-19; T-MOB-67).
/// Route `/talk/:conversationId/video`.
///
/// The camera and microphone are asked for first (T-MOB-72). The front camera records at low
/// resolution and stops by itself at 30 s, with a visible countdown. The clip is compressed to
/// 360p on the phone and checked (at most 30 000 ms and 8 000 000 bytes) before it can be sent;
/// "পাঠান" queues clip and poster in the outbox, which uploads them.
class VideoMessageScreen extends ConsumerStatefulWidget {
  const VideoMessageScreen({super.key, required this.conversationId});

  final String conversationId;

  @override
  ConsumerState<VideoMessageScreen> createState() => _VideoMessageScreenState();
}

class _VideoMessageScreenState extends ConsumerState<VideoMessageScreen> {
  static const _tick = Duration(milliseconds: 100);

  var _phase = _Phase.starting;
  var _elapsedMs = 0;
  Timer? _timer;
  VideoRecorder? _recorder;
  CompressedVideo? _clip;
  String? _rawPath;
  var _handedOver = false;
  var _disposed = false;
  var _stopping = false;

  @override
  void initState() {
    super.initState();
    unawaited(_begin());
  }

  @override
  void dispose() {
    _disposed = true;
    _timer?.cancel();
    final recorder = _recorder;
    if (recorder != null) {
      if (_phase == _Phase.recording) {
        unawaited(_stopQuietly(recorder));
      } else {
        unawaited(recorder.dispose());
      }
    }
    _deleteFiles(keepClip: _handedOver);
    super.dispose();
  }

  Future<void> _stopQuietly(VideoRecorder r) async {
    try {
      _rawPath = await r.stop();
    } catch (_) {}
    await r.dispose();
    _deleteFiles(keepClip: _handedOver);
  }

  void _deleteFiles({bool keepClip = false}) {
    final paths = [
      _rawPath,
      if (!keepClip) _clip?.file.path,
      if (!keepClip) _clip?.thumb.path,
    ];
    if (!keepClip) _clip = null;
    _rawPath = null;
    for (final p in paths.whereType<String>()) {
      try {
        final f = File(p);
        if (f.existsSync()) f.deleteSync();
      } catch (_) {}
    }
  }

  Future<void> _begin() async {
    setState(() => _phase = _Phase.starting);
    final gate = ref.read(permissionGateProvider);
    final cam = await gate.ensure(PermissionKind.camera, context);
    if (_disposed) return;
    if (!cam.isGranted) return _leave();
    if (!mounted) return;
    final mic = await gate.ensure(PermissionKind.microphone, context);
    if (_disposed) return;
    if (!mic.isGranted) return _leave();
    final recorder = _recorder = ref.read(videoRecorderFactoryProvider)();
    try {
      await recorder.prepare();
    } catch (_) {
      if (!_disposed) setState(() => _phase = _Phase.failed);
      return;
    }
    if (!_disposed) setState(() => _phase = _Phase.ready);
  }

  void _leave() {
    if (mounted) unawaited(Navigator.of(context).maybePop());
  }

  Future<void> _record() async {
    final recorder = _recorder;
    if (recorder == null || _phase != _Phase.ready) return;
    try {
      await recorder.start();
    } catch (_) {
      if (!_disposed) setState(() => _phase = _Phase.failed);
      return;
    }
    if (_disposed) return;
    _elapsedMs = 0;
    _timer = Timer.periodic(_tick, (_) => _onTick());
    setState(() => _phase = _Phase.recording);
  }

  void _onTick() {
    if (_phase != _Phase.recording) return;
    setState(() => _elapsedMs += _tick.inMilliseconds);
    if (_elapsedMs >= videoRecordMaxMs) unawaited(_stop());
  }

  Future<void> _stop() async {
    if (_phase != _Phase.recording || _stopping) return;
    _stopping = true;
    _timer?.cancel();
    setState(() => _phase = _Phase.processing);
    try {
      final path = _rawPath = await _recorder!.stop();
      final clip = await ref.read(videoCompressorProvider).compress(File(path));
      if (_disposed) {
        _clip = clip;
        _deleteFiles();
        return;
      }
      _deleteRaw(path, clip);
      setState(() {
        _clip = clip;
        _phase = _Phase.review;
      });
    } on VideoTooLarge {
      _deleteFiles();
      if (!_disposed) setState(() => _phase = _Phase.tooBig);
    } catch (_) {
      _deleteFiles();
      if (!_disposed) setState(() => _phase = _Phase.failed);
    } finally {
      _stopping = false;
    }
  }

  /// The uncompressed recording is not needed once the compressed clip exists.
  void _deleteRaw(String path, CompressedVideo clip) {
    _rawPath = null;
    if (path == clip.file.path) return;
    try {
      final f = File(path);
      if (f.existsSync()) f.deleteSync();
    } catch (_) {}
  }

  void _discard() {
    _timer?.cancel();
    _leave();
  }

  Future<void> _again() async {
    _deleteFiles();
    setState(() => _phase = _Phase.ready);
  }

  Future<void> _send() async {
    final clip = _clip;
    if (clip == null) return;
    _handedOver = true; // the outbox deletes both files after the confirm
    await ref.read(chatRepositoryProvider).sendVideo(
          widget.conversationId,
          clip.file,
          clip.thumb,
          clip.durationMs,
        );
    _leave();
  }

  @override
  Widget build(BuildContext context) {
    final p = ChatPalette.of(context);
    final l10n = context.l10n;
    final style = ref.watch(numeralStyleProvider);
    final recording = _phase == _Phase.recording;
    final remainingS = ((videoRecordMaxMs - _elapsedMs) / 1000).ceil();
    final error = _phase == _Phase.tooBig || _phase == _Phase.failed;

    Widget button(
      String key,
      String label,
      VoidCallback? onTap, {
      bool primary = false,
      bool danger = false,
    }) =>
        FilledButton(
          key: ValueKey(key),
          style: FilledButton.styleFrom(
            backgroundColor: primary
                ? p.green
                : danger
                    ? AppTokens.danger
                    : p.header,
            foregroundColor: primary
                ? p.onGreen
                : danger
                    ? AppTokens.white
                    : p.ink,
            minimumSize: const Size.fromHeight(AppTokens.simplePrimaryMin),
            shape: const StadiumBorder(),
            textStyle:
                const TextStyle(fontSize: 22, fontWeight: FontWeight.w700),
          ),
          onPressed: onTap,
          child: Text(label),
        );

    return Scaffold(
      backgroundColor: p.bg,
      body: SafeArea(
        child: SingleChildScrollView(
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
                        l10n.chat_video_title,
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
                  l10n.chat_video_subtitle,
                  style: TextStyle(fontSize: 16, color: p.muted),
                ),
              ),
              Container(
                margin: const EdgeInsets.fromLTRB(20, 24, 20, 0),
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: p.header,
                  border: Border.all(color: p.border),
                  borderRadius: BorderRadius.circular(28),
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (recording)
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
                            l10n.chat_video_recording,
                            style: const TextStyle(
                              fontSize: 18,
                              fontWeight: FontWeight.w700,
                              color: AppTokens.danger,
                            ),
                          ),
                        ],
                      )
                    else
                      Text(
                        error
                            ? (_phase == _Phase.tooBig
                                ? l10n.chat_video_tooBig
                                : l10n.chat_video_startFailed)
                            : _phase == _Phase.review
                                ? l10n.chat_video_reviewing
                                : _phase == _Phase.processing
                                    ? l10n.chat_video_processing
                                    : _phase == _Phase.ready
                                        ? l10n.chat_video_prompt
                                        : l10n.chat_video_ready,
                        key: ValueKey(error ? 'video-error' : 'video-status'),
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w700,
                          color: error ? AppTokens.danger : p.ink,
                        ),
                      ),
                    const SizedBox(height: 12),
                    if (_phase == _Phase.ready || recording)
                      ClipRRect(
                        borderRadius: BorderRadius.circular(16),
                        child: AspectRatio(
                          aspectRatio: 352 / 288,
                          child: _recorder!.preview(),
                        ),
                      )
                    else if (_phase == _Phase.review && _clip != null)
                      ClipRRect(
                        borderRadius: BorderRadius.circular(16),
                        child: AspectRatio(
                          aspectRatio: 352 / 288,
                          child: Image.file(
                            _clip!.thumb,
                            key: const ValueKey('video-thumb'),
                            fit: BoxFit.cover,
                            errorBuilder: (_, __, ___) =>
                                const ColoredBox(color: ChatPalette.video),
                          ),
                        ),
                      )
                    else if (_phase == _Phase.processing ||
                        _phase == _Phase.starting)
                      const Padding(
                        padding: EdgeInsets.all(24),
                        child: CircularProgressIndicator(),
                      ),
                    if (recording) ...[
                      const SizedBox(height: 12),
                      Text(
                        chatDuration(
                          (videoRecordMaxMs - _elapsedMs).clamp(0, 1 << 30),
                          style,
                        ),
                        key: const ValueKey('video-timer'),
                        style: const TextStyle(
                          fontSize: 48,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      Text(
                        l10n.chat_video_remaining(
                          chatDigits('$remainingS', style),
                        ),
                        key: const ValueKey('video-countdown'),
                        style: TextStyle(fontSize: 16, color: p.muted),
                      ),
                    ],
                    if (_phase == _Phase.review && _clip != null) ...[
                      const SizedBox(height: 12),
                      Text(
                        chatDuration(_clip!.durationMs, style),
                        key: const ValueKey('video-duration'),
                        style: const TextStyle(
                          fontSize: 32,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      Text(
                        l10n.chat_video_info,
                        style: TextStyle(fontSize: 16, color: p.muted),
                      ),
                    ],
                  ],
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 20, 20, 16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (_phase == _Phase.ready)
                      button(
                        'video-record',
                        l10n.chat_video_record,
                        _record,
                        danger: true,
                      ),
                    if (recording)
                      button(
                        'video-stop',
                        l10n.chat_video_stop,
                        _stop,
                        danger: true,
                      ),
                    if (_phase == _Phase.review)
                      button(
                        'video-send',
                        l10n.chat_video_send,
                        _send,
                        primary: true,
                      ),
                    if (_phase == _Phase.review ||
                        _phase == _Phase.tooBig ||
                        _phase == _Phase.failed) ...[
                      const SizedBox(height: 12),
                      button(
                        'video-again',
                        l10n.chat_video_again,
                        _phase == _Phase.failed ? _begin : _again,
                      ),
                    ],
                    const SizedBox(height: 12),
                    button(
                      'video-discard',
                      l10n.chat_video_discard,
                      _discard,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
