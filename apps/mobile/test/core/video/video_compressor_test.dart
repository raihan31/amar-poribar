import 'dart:io';

import 'package:amar_poribar/core/video/video_compressor.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  late Directory dir;
  late File input;

  setUp(() {
    dir = Directory.systemTemp.createTempSync('vcomp');
    input = File('${dir.path}/in.mp4')..writeAsBytesSync([1]);
  });
  tearDown(() => dir.deleteSync(recursive: true));

  test('one pass is enough under 8 MB; the poster is written beside the clip',
      () async {
    final fake = FakeVideoCompressPlatform(sizes: [3000000]);
    final out = await VideoCompressor(fake).compress(input);
    expect(fake.calls.where((c) => c.startsWith('compress')), [
      'compress low',
    ]);
    expect(out.bytes, 3000000);
    expect(out.durationMs, 12000);
    expect(out.thumb.path, videoThumbPath(out.file.path));
    expect(out.thumb.lengthSync(), 20000);
  });

  test('over 8 MB: reduces quality exactly once more', () async {
    final fake = FakeVideoCompressPlatform(sizes: [9000000, 6000000]);
    final out = await VideoCompressor(fake).compress(input);
    expect(fake.calls.where((c) => c.startsWith('compress')), [
      'compress low',
      'compress lower',
    ]);
    expect(out.bytes, 6000000);
  });

  test('still over 8 MB after the second pass: too large', () async {
    final fake = FakeVideoCompressPlatform(sizes: [9000000, 8500000]);
    await expectLater(
      VideoCompressor(fake).compress(input),
      throwsA(isA<VideoTooLarge>()),
    );
    expect(fake.calls.where((c) => c.startsWith('compress')).length, 2);
  });

  test('longer than 30 s (beyond the 1 s encoder slack): too large', () async {
    final fake = FakeVideoCompressPlatform(durationMs: 31500);
    await expectLater(
      VideoCompressor(fake).compress(input),
      throwsA(isA<VideoTooLarge>()),
    );
  });

  test('a few frames over 30 s are declared as exactly 30 000 ms', () async {
    final fake = FakeVideoCompressPlatform(durationMs: 30040);
    final out = await VideoCompressor(fake).compress(input);
    expect(out.durationMs, 30000);
  });

  test('a poster over 60 KiB is retried at lower quality', () async {
    final fake = FakeVideoCompressPlatform(thumbSizes: [90000, 50000]);
    final out = await VideoCompressor(fake).compress(input);
    expect(
      fake.calls.where((c) => c.startsWith('thumbnail')),
      ['thumbnail 60', 'thumbnail 40'],
    );
    expect(out.thumb.lengthSync(), 50000);
  });
}
