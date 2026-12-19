import 'dart:io';

import 'package:flutter_image_compress/flutter_image_compress.dart';
import 'package:image_picker/image_picker.dart';
import 'package:path_provider/path_provider.dart';

/// The largest photo that is uploaded (T-MOB-60 step 2).
const receiptMaxBytes = 300 * 1024;
const receiptMaxEdge = 1600;

/// Quality is lowered in these steps until the photo fits (80 → 50).
const receiptQualitySteps = [80, 70, 60, 50];

enum ReceiptSource { camera, gallery }

/// The compressed photo is still bigger than [receiptMaxBytes] at the lowest quality.
class ReceiptTooLarge implements Exception {
  const ReceiptTooLarge(this.bytes);
  final int bytes;
  @override
  String toString() => 'Receipt photo is $bytes bytes, limit $receiptMaxBytes';
}

/// The platform side (camera, gallery, JPEG encoder) behind an interface so tests inject a fake.
abstract class ReceiptImagePlatform {
  /// A photo path, or null when the person cancelled.
  Future<String?> pick(ReceiptSource source);

  /// Re-encodes [path] as JPEG with the longest edge at most [maxEdge]; returns the new path.
  Future<String?> compress(
    String path, {
    required int quality,
    required int maxEdge,
  });
}

class PluginReceiptImagePlatform implements ReceiptImagePlatform {
  PluginReceiptImagePlatform([ImagePicker? picker])
      : _picker = picker ?? ImagePicker();
  final ImagePicker _picker;

  @override
  Future<String?> pick(ReceiptSource source) async {
    final f = await _picker.pickImage(
      source: source == ReceiptSource.camera
          ? ImageSource.camera
          : ImageSource.gallery,
    );
    return f?.path;
  }

  @override
  Future<String?> compress(
    String path, {
    required int quality,
    required int maxEdge,
  }) async {
    final dir = await getTemporaryDirectory();
    final target =
        '${dir.path}/receipt_${DateTime.now().microsecondsSinceEpoch}.jpg';
    final out = await FlutterImageCompress.compressAndGetFile(
      path,
      target,
      quality: quality,
      minWidth: maxEdge,
      minHeight: maxEdge,
      format: CompressFormat.jpeg,
    );
    return out?.path;
  }
}

/// Squeezes [source] to a JPEG of at most [receiptMaxBytes], trying quality 80, 70, 60, 50.
/// Verifies the size of what the encoder wrote and throws [ReceiptTooLarge] when even the last
/// step is over the limit, so an oversized photo is never uploaded.
Future<File> compressReceipt(
  File source,
  ReceiptImagePlatform platform,
) async {
  var last = 0;
  for (final q in receiptQualitySteps) {
    final path = await platform.compress(
      source.path,
      quality: q,
      maxEdge: receiptMaxEdge,
    );
    if (path == null) continue;
    final out = File(path);
    last = await out.length();
    if (last <= receiptMaxBytes) return out;
  }
  throw ReceiptTooLarge(last);
}
