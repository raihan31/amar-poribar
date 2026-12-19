import 'dart:async';

import 'package:camera/camera.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Longest clip: 30 s (FR-VMSG-01).
const videoRecordMaxMs = 30000;

/// Records one video message clip (T-MOB-67): front camera, low resolution, at most 30 s.
abstract class VideoRecorder {
  /// Opens the camera (front by default, `ResolutionPreset.low`, 352×288).
  Future<void> prepare();

  /// The live camera picture; valid after [prepare].
  Widget preview();

  Future<void> start();

  /// Stops and returns the path of the recorded file.
  Future<String> stop();

  Future<void> dispose();
}

/// `camera` plugin recorder.
class CameraVideoRecorder implements VideoRecorder {
  CameraController? _controller;

  @override
  Future<void> prepare() async {
    final cameras = await availableCameras();
    if (cameras.isEmpty) throw StateError('no camera');
    final camera = cameras.firstWhere(
      (c) => c.lensDirection == CameraLensDirection.front,
      orElse: () => cameras.first,
    );
    final controller = CameraController(
      camera,
      ResolutionPreset.low,
      enableAudio: true,
    );
    _controller = controller;
    await controller.initialize();
  }

  @override
  Widget preview() {
    final c = _controller;
    if (c == null || !c.value.isInitialized) return const SizedBox.shrink();
    return CameraPreview(c);
  }

  @override
  Future<void> start() => _controller!.startVideoRecording();

  @override
  Future<String> stop() async => (await _controller!.stopVideoRecording()).path;

  @override
  Future<void> dispose() async => _controller?.dispose();
}

/// Test double: "records" the file at [path] with [bytes] bytes.
class FakeVideoRecorder implements VideoRecorder {
  FakeVideoRecorder({this.failPrepare = false});

  final bool failPrepare;
  final List<String> calls = [];
  String path = '';
  int bytes = 100;

  @override
  Future<void> prepare() async {
    calls.add('prepare');
    if (failPrepare) throw StateError('no camera');
  }

  @override
  Widget preview() => const SizedBox.expand(key: ValueKey('fake-camera'));

  @override
  Future<void> start() async => calls.add('start');

  @override
  Future<String> stop() async {
    calls.add('stop');
    return path;
  }

  @override
  Future<void> dispose() async => calls.add('dispose');
}

/// Makes a recorder for each screen visit; tests override it with a [FakeVideoRecorder].
final videoRecorderFactoryProvider =
    Provider<VideoRecorder Function()>((ref) => CameraVideoRecorder.new);
