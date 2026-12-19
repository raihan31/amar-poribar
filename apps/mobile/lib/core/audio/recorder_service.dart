import 'dart:async';
import 'dart:io';
import 'dart:math' as math;

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:just_audio/just_audio.dart';
import 'package:path_provider/path_provider.dart';
import 'package:record/record.dart';
import 'package:uuid/uuid.dart';

/// Records one voice note at a time (FR-VNOTE-01, -02; T-MOB-45).
abstract class RecorderService {
  /// Starts recording into [path] (mono AAC-LC `.m4a`, about 32 kbps).
  Future<void> start(String path);

  /// Stops and finishes the file written by [start]. Safe to call when not recording.
  Future<void> stop();

  /// Input loudness while recording, 0 (silence) to 1 (loud).
  Stream<double> get amplitude;

  /// Length of the recorded file at [path].
  Future<int> durationMs(String path);

  /// Releases the microphone.
  Future<void> dispose();
}

/// `record` package recorder: `AudioEncoder.aacLc`, 32 kbps, 22.05 kHz, one channel.
class DeviceRecorderService implements RecorderService {
  DeviceRecorderService({AudioRecorder? recorder})
      : _recorder = recorder ?? AudioRecorder();

  static const config = RecordConfig(
    encoder: AudioEncoder.aacLc,
    bitRate: 32000,
    sampleRate: 22050,
    numChannels: 1,
  );

  final AudioRecorder _recorder;

  @override
  Future<void> start(String path) => _recorder.start(config, path: path);

  @override
  Future<void> stop() async {
    if (await _recorder.isRecording()) await _recorder.stop();
  }

  /// Decibels (-60 and below = silence, 0 = full scale) mapped to 0..1.
  static double level(double decibels) => (math.max(decibels, -60) + 60) / 60;

  @override
  Stream<double> get amplitude => _recorder
      .onAmplitudeChanged(const Duration(milliseconds: 100))
      .map((a) => level(a.current));

  @override
  Future<int> durationMs(String path) async {
    final player = AudioPlayer();
    try {
      final d = await player.setFilePath(path);
      return d?.inMilliseconds ?? 0;
    } finally {
      await player.dispose();
    }
  }

  @override
  Future<void> dispose() => _recorder.dispose();
}

/// In-memory recorder for tests and previews: writes [bytes] zero bytes on [stop] and lets the
/// test drive [amplitude] with [emit].
class FakeRecorderService implements RecorderService {
  FakeRecorderService({this.bytes = 20000, this.reportedDurationMs});

  /// Size of the file "recorded".
  int bytes;

  /// What [durationMs] returns; null = 0 (the screen then uses its own timer).
  int? reportedDurationMs;
  final _levels = StreamController<double>.broadcast();
  final List<String> calls = [];
  String? _path;
  bool recording = false;

  @override
  Future<void> start(String path) async {
    calls.add('start');
    _path = path;
    recording = true;
  }

  @override
  Future<void> stop() async {
    calls.add('stop');
    if (!recording) return;
    recording = false;
    final p = _path;
    if (p != null) File(p).writeAsBytesSync(List.filled(bytes, 0));
  }

  void emit(double level) => _levels.add(level);

  @override
  Stream<double> get amplitude => _levels.stream;

  @override
  Future<int> durationMs(String path) async => reportedDurationMs ?? 0;

  @override
  Future<void> dispose() async {
    calls.add('dispose');
    await _levels.close();
  }
}

/// Where the recorder writes (a new file name each time). Tests override it.
final voiceTempPathProvider = Provider<Future<String> Function()>(
  (ref) => () async {
    final dir = await getTemporaryDirectory();
    return '${dir.path}/voice-${const Uuid().v4()}.m4a';
  },
);

final recorderServiceProvider = Provider<RecorderService>((ref) {
  final service = DeviceRecorderService();
  ref.onDispose(() => unawaited(service.dispose()));
  return service;
});
