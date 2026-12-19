import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:video_compress/video_compress.dart';

/// Limits of a video message (FR-VMSG-01, NFR-19; SRS §8.4).
const videoMaxDurationMs = 30000;
const videoMaxBytes = 8000000;
const videoThumbMaxBytes = 61440;
const videoMime = 'video/mp4';

/// How hard the encoder squeezes. [low] is the 360p default; [lower] is used once when the
/// first result is still over [videoMaxBytes].
enum VideoCompressLevel { low, lower }

/// What the platform encoder produced.
class VideoCompressResult {
  const VideoCompressResult({
    required this.path,
    required this.durationMs,
    required this.bytes,
  });
  final String path;
  final int durationMs;
  final int bytes;
}

/// The platform side of compression (the `video_compress` plugin), behind an interface so
/// tests inject a fake.
abstract class VideoCompressPlatform {
  /// Re-encodes [path] at [level]; null when the encoder gave nothing back.
  Future<VideoCompressResult?> compress(String path, VideoCompressLevel level);

  /// A JPEG frame of [path]; [quality] is 1..100.
  Future<Uint8List> thumbnail(String path, {required int quality});

  Future<void> cancel();
}

class PluginVideoCompressPlatform implements VideoCompressPlatform {
  @override
  Future<VideoCompressResult?> compress(
    String path,
    VideoCompressLevel level,
  ) async {
    final info = await VideoCompress.compressVideo(
      path,
      quality: VideoQuality.LowQuality, // 360p
      deleteOrigin: false,
      includeAudio: true,
      frameRate: level == VideoCompressLevel.low ? 24 : 12,
    );
    final out = info?.path;
    if (info == null || out == null) return null;
    return VideoCompressResult(
      path: out,
      durationMs: (info.duration ?? 0).round(),
      bytes: info.filesize ?? File(out).lengthSync(),
    );
  }

  @override
  Future<Uint8List> thumbnail(String path, {required int quality}) async {
    final bytes = await VideoCompress.getByteThumbnail(
      path,
      quality: quality,
      position: -1,
    );
    return Uint8List.fromList(bytes ?? const []);
  }

  @override
  Future<void> cancel() => VideoCompress.cancelCompression();
}

/// Why a clip cannot be sent: over 30 s or still over 8 MB after the second pass.
class VideoTooLarge implements Exception {
  const VideoTooLarge();
  @override
  String toString() => 'VideoTooLarge';
}

/// A clip ready for the outbox: compressed file, its JPEG poster and the numbers to declare.
class CompressedVideo {
  const CompressedVideo({
    required this.file,
    required this.thumb,
    required this.durationMs,
    required this.bytes,
  });
  final File file;
  final File thumb;
  final int durationMs;
  final int bytes;
}

/// Compresses a recording to 360p and checks it against the limits **before** anything is
/// uploaded (AC-21 style): duration at most 30 000 ms, size at most 8 000 000 bytes (one more,
/// stronger pass when the first is too big), poster at most 60 KiB.
class VideoCompressor {
  VideoCompressor(this._platform);
  final VideoCompressPlatform _platform;

  /// The encoder may report a few frames over the 30 s the recorder stopped at.
  static const durationSlackMs = 1000;

  Future<CompressedVideo> compress(File input) async {
    var result = await _platform.compress(input.path, VideoCompressLevel.low);
    if (result != null && result.bytes > videoMaxBytes) {
      result = await _platform.compress(input.path, VideoCompressLevel.lower);
    }
    if (result == null || result.bytes <= 0) {
      throw StateError('compression failed');
    }
    if (result.bytes > videoMaxBytes ||
        result.durationMs > videoMaxDurationMs + durationSlackMs) {
      throw const VideoTooLarge();
    }
    var quality = 60;
    var thumb = await _platform.thumbnail(result.path, quality: quality);
    while (thumb.length > videoThumbMaxBytes && quality > 10) {
      quality -= 20;
      thumb = await _platform.thumbnail(result.path, quality: quality);
    }
    if (thumb.length > videoThumbMaxBytes) throw const VideoTooLarge();
    final thumbFile = File(videoThumbPath(result.path));
    thumbFile.writeAsBytesSync(thumb, flush: true);
    return CompressedVideo(
      file: File(result.path),
      thumb: thumbFile,
      durationMs: result.durationMs > videoMaxDurationMs
          ? videoMaxDurationMs
          : result.durationMs,
      bytes: result.bytes,
    );
  }

  Future<void> cancel() => _platform.cancel();
}

/// The poster that travels with the clip at [videoPath] (outbox rows carry only the video
/// path; the poster sits beside it).
String videoThumbPath(String videoPath) => '$videoPath.thumb.jpg';

/// In-memory platform for tests: [compress] writes [sizes] zero bytes (first pass, second
/// pass), [thumbnail] returns [thumbSizes] bytes per quality tried.
class FakeVideoCompressPlatform implements VideoCompressPlatform {
  FakeVideoCompressPlatform({
    this.sizes = const [1000000, 500000],
    this.durationMs = 12000,
    this.thumbSizes = const [20000],
  });

  List<int> sizes;
  int durationMs;
  List<int> thumbSizes;
  final List<String> calls = [];

  @override
  Future<VideoCompressResult?> compress(
    String path,
    VideoCompressLevel level,
  ) async {
    calls.add('compress ${level.name}');
    final size = sizes[level.index.clamp(0, sizes.length - 1)];
    final out = File('$path.c${level.index}.mp4')..writeAsBytesSync([0]);
    return VideoCompressResult(
      path: out.path,
      durationMs: durationMs,
      bytes: size,
    );
  }

  @override
  Future<Uint8List> thumbnail(String path, {required int quality}) async {
    calls.add('thumbnail $quality');
    final i = calls.where((c) => c.startsWith('thumbnail')).length - 1;
    return Uint8List(thumbSizes[i.clamp(0, thumbSizes.length - 1)]);
  }

  @override
  Future<void> cancel() async => calls.add('cancel');
}

final videoCompressorProvider = Provider<VideoCompressor>(
  (ref) => VideoCompressor(PluginVideoCompressPlatform()),
);
