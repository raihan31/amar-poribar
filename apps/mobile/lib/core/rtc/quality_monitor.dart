/// Stats-based degradation of a call (FR-VIDEO-06, SRS §8.5, AC-34).
///
/// `getStats()` is sampled every 2 s; [StatsSampler] turns two consecutive reports into a
/// [StatsSample] (packet loss, round-trip time, outbound bitrate) and [QualityMonitor] runs the
/// mode state machine:
///
/// - start at [CallMode.video360] (max 400 kbps video, 15 fps), or [CallMode.audioOnly] when
///   this side has no camera;
/// - loss > 8 % for 5 s → [CallMode.video240];
/// - loss > 15 % for 5 s → [CallMode.audioOnly] (video track disabled, "শুধু কথা চলছে");
/// - loss < 3 % for 15 s → one level up, never above where the call started.
///
/// The label is [QualityLevel.good] below 5 % loss, [QualityLevel.weak] from 5 %, and
/// [QualityLevel.none] while disconnected.
library;

import 'dart:async';

import 'package:flutter_webrtc/flutter_webrtc.dart' show StatsReport;

import '../../l10n/gen/app_localizations.dart';

/// Media mode of the local video sender, best first.
enum CallMode { video360, video240, audioOnly }

/// Connection-quality label shown as words and icon (FR-VIDEO-05).
enum QualityLevel { good, weak, none }

/// What the call screen shows: the label and whether video is still on.
class CallQuality {
  const CallQuality({required this.level, required this.mode});

  final QualityLevel level;
  final CallMode mode;

  /// "শুধু কথা চলছে" is shown instead of the video.
  bool get audioOnly => mode == CallMode.audioOnly;

  @override
  bool operator ==(Object other) =>
      other is CallQuality && other.level == level && other.mode == mode;

  @override
  int get hashCode => Object.hash(level, mode);

  @override
  String toString() => 'CallQuality(${level.name}, ${mode.name})';

  /// The words on the call screen: "শুধু কথা চলছে" in audio-only while connected, else the
  /// connection label ("ভালো সংযোগ", "দুর্বল সংযোগ", "সংযোগ নেই").
  String label(AppLocalizations l10n) {
    if (level != QualityLevel.none && audioOnly) {
      return l10n.call_quality_audioOnly;
    }
    return switch (level) {
      QualityLevel.good => l10n.call_quality_good,
      QualityLevel.weak => l10n.call_quality_weak,
      QualityLevel.none => l10n.call_quality_none,
    };
  }
}

/// One 2-second stats window.
class StatsSample {
  const StatsSample({
    required this.at,
    required this.packetLossPercent,
    this.rttMs,
    this.outboundBitrate,
  });

  /// End of the window.
  final DateTime at;
  final double packetLossPercent;
  final double? rttMs;

  /// Bits per second sent in the window (all outbound RTP streams).
  final double? outboundBitrate;
}

/// Turns raw `getStats()` reports into [StatsSample]s (deltas between two calls).
class StatsSampler {
  StatsSampler({DateTime Function()? clock}) : _clock = clock ?? DateTime.now;

  final DateTime Function() _clock;
  _Totals? _prev;

  /// The sample since the previous call; null on the first call (no delta yet).
  StatsSample? add(List<StatsReport> reports) {
    final now = _clock();
    var received = 0.0;
    var lost = 0.0;
    var bytesSent = 0.0;
    double? remoteLoss;
    double? rtt;
    double? remoteRtt;
    for (final r in reports) {
      final v = r.values;
      switch (r.type) {
        case 'inbound-rtp':
          received += _num(v['packetsReceived']) ?? 0;
          lost += _num(v['packetsLost']) ?? 0;
        case 'outbound-rtp':
          bytesSent += _num(v['bytesSent']) ?? 0;
        case 'remote-inbound-rtp':
          final f = _num(v['fractionLost']);
          if (f != null) {
            final pct = f * 100;
            remoteLoss =
                remoteLoss == null || pct > remoteLoss ? pct : remoteLoss;
          }
          final t = _num(v['roundTripTime']);
          if (t != null) remoteRtt = t * 1000;
        case 'candidate-pair':
          final active = v['nominated'] == true ||
              v['nominated'] == 'true' ||
              v['state'] == 'succeeded';
          final t = _num(v['currentRoundTripTime']);
          if (active && t != null) rtt = t * 1000;
      }
    }
    final totals = _Totals(now, received, lost, bytesSent);
    final prev = _prev;
    _prev = totals;
    if (prev == null) return null;

    final dRecv = (received - prev.received).clamp(0, double.infinity);
    final dLost = (lost - prev.lost).clamp(0, double.infinity);
    final inboundLoss =
        dRecv + dLost == 0 ? 0.0 : dLost * 100 / (dRecv + dLost);
    final loss = remoteLoss != null && remoteLoss > inboundLoss
        ? remoteLoss
        : inboundLoss;
    final seconds = now.difference(prev.at).inMicroseconds / 1e6;
    final dBytes = (bytesSent - prev.bytesSent).clamp(0, double.infinity);
    return StatsSample(
      at: now,
      packetLossPercent: loss.toDouble(),
      rttMs: rtt ?? remoteRtt,
      outboundBitrate: seconds > 0 ? dBytes * 8 / seconds : null,
    );
  }

  static double? _num(Object? v) => switch (v) {
        num n => n.toDouble(),
        String s => double.tryParse(s),
        _ => null,
      };
}

class _Totals {
  const _Totals(this.at, this.received, this.lost, this.bytesSent);
  final DateTime at;
  final double received;
  final double lost;
  final double bytesSent;
}

/// The degradation state machine (see the library comment). Feed it with [add] every
/// [interval] and with [connection] on peer-connection changes.
class QualityMonitor {
  QualityMonitor({
    bool video = true,
    this.onMode,
    this.interval = const Duration(seconds: 2),
  })  : _best = video ? CallMode.video360 : CallMode.audioOnly,
        _mode = video ? CallMode.video360 : CallMode.audioOnly;

  /// Called when the mode changes, so the engine can re-encode or stop video.
  final FutureOr<void> Function(CallMode mode)? onMode;

  /// Sampling period; a sample covers the [interval] before its time.
  final Duration interval;

  static const degradeAfter = Duration(seconds: 5);
  static const recoverAfter = Duration(seconds: 15);
  static const lossTo240 = 8.0;
  static const lossToAudio = 15.0;
  static const lossRecover = 3.0;
  static const lossWeak = 5.0;

  final _ctl = StreamController<CallQuality>.broadcast();
  CallMode _best;
  CallMode _mode;
  bool _connected = true;
  double _loss = 0;
  DateTime? _over8Since;
  DateTime? _over15Since;
  DateTime? _under3Since;

  CallMode get mode => _mode;

  CallQuality get current => CallQuality(level: _level, mode: _mode);

  /// Every change of [current].
  Stream<CallQuality> get quality => _ctl.stream;

  QualityLevel get _level {
    if (!_connected) return QualityLevel.none;
    return _loss < lossWeak ? QualityLevel.good : QualityLevel.weak;
  }

  /// Whether this side sends video at all (camera denied → false: always audio-only).
  void setVideo(bool video) {
    final before = current;
    _best = video ? CallMode.video360 : CallMode.audioOnly;
    _mode = _best;
    _resetStreaks();
    _changed(before, modeChanged: true);
  }

  /// The peer connection is (not) connected; while not, the label is [QualityLevel.none].
  void connection({required bool connected}) {
    if (connected == _connected) return;
    final before = current;
    _connected = connected;
    if (!connected) _resetStreaks();
    _changed(before);
  }

  /// One stats window.
  void add(StatsSample s) {
    final before = current;
    final start = s.at.subtract(interval);
    final loss = s.packetLossPercent;
    _loss = loss;

    _over15Since = loss > lossToAudio ? (_over15Since ?? start) : null;
    _over8Since = loss > lossTo240 ? (_over8Since ?? start) : null;
    _under3Since = loss < lossRecover ? (_under3Since ?? start) : null;

    var next = _mode;
    final o15 = _over15Since;
    final o8 = _over8Since;
    final u3 = _under3Since;
    if (o15 != null && s.at.difference(o15) >= degradeAfter) {
      next = CallMode.audioOnly;
    } else if (o8 != null &&
        s.at.difference(o8) >= degradeAfter &&
        _mode == CallMode.video360) {
      next = CallMode.video240;
    } else if (u3 != null &&
        s.at.difference(u3) >= recoverAfter &&
        _mode.index > _best.index) {
      next = CallMode.values[_mode.index - 1];
      // The next step up needs its own 15 s of good network.
      _under3Since = s.at;
    }
    final modeChanged = next != _mode;
    _mode = next;
    _changed(before, modeChanged: modeChanged);
  }

  void _resetStreaks() {
    _over8Since = null;
    _over15Since = null;
    _under3Since = null;
  }

  void _changed(CallQuality before, {bool modeChanged = false}) {
    if (modeChanged) {
      final cb = onMode;
      if (cb != null) {
        unawaited(Future<void>.sync(() => cb(_mode)).catchError((Object _) {}));
      }
    }
    final now = current;
    if (now != before && !_ctl.isClosed) _ctl.add(now);
  }

  Future<void> dispose() => _ctl.close();
}
