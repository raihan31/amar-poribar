import 'package:amar_poribar/core/vibration/vibration_engine.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Intensity (FR-NUDGE-02)', () {
    test('patterns are exact', () {
      expect(Intensity.soft.pattern, [0, 200]);
      expect(Intensity.medium.pattern, [0, 300, 150, 300]);
      expect(Intensity.strong.pattern, [0, 500, 200, 500, 200, 500]);
      expect(callRingPattern, [0, 800, 400, 800]);
    });

    test('wire values; unknown is medium', () {
      expect(Intensity.fromWire('soft'), Intensity.soft);
      expect(Intensity.fromWire('medium'), Intensity.medium);
      expect(Intensity.fromWire('strong'), Intensity.strong);
      expect(Intensity.fromWire('normal'), Intensity.medium);
      expect(Intensity.fromWire(null), Intensity.medium);
    });
  });

  group('DeviceVibrationEngine', () {
    const channel = MethodChannel('vibration');
    late List<MethodCall> calls;

    setUp(() {
      calls = [];
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
        calls.add(call);
        return null;
      });
    });

    tearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, null);
    });

    test('play sends the exact pattern once (no repeat)', () async {
      const engine = DeviceVibrationEngine();
      for (final i in Intensity.values) {
        await engine.play(i);
      }
      expect(calls.map((c) => c.method), ['vibrate', 'vibrate', 'vibrate']);
      expect(
        [for (final c in calls) (c.arguments as Map)['pattern']],
        [
          [0, 200],
          [0, 300, 150, 300],
          [0, 500, 200, 500, 200, 500],
        ],
      );
      expect(
        calls.every((c) => (c.arguments as Map)['repeat'] == -1),
        isTrue,
      );
    });

    test('ring repeats the call pattern from the start until cancel', () async {
      const engine = DeviceVibrationEngine();
      await engine.ring();
      await engine.cancel();
      expect(calls.map((c) => c.method), ['vibrate', 'cancel']);
      final args = calls.first.arguments as Map;
      expect(args['pattern'], [0, 800, 400, 800]);
      expect(args['repeat'], 0);
    });

    test('a missing plugin never throws', () async {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(
        channel,
        (call) async => throw PlatformException(code: 'no_vibrator'),
      );
      const engine = DeviceVibrationEngine();
      await engine.play(Intensity.strong);
      await engine.ring();
      await engine.cancel();
    });
  });

  group('RecordingVibrationEngine', () {
    test('records patterns, ring and cancel', () async {
      final e = RecordingVibrationEngine();
      await e.play(Intensity.soft);
      await e.ring();
      expect(e.ringing, isTrue);
      await e.cancel();
      expect(e.patterns, [
        [0, 200],
        [0, 800, 400, 800],
      ]);
      expect(e.cancels, 1);
      expect(e.ringing, isFalse);
      expect(await e.hasVibrator(), isTrue);
      expect(
        await RecordingVibrationEngine(available: false).hasVibrator(),
        isFalse,
      );
    });
  });
}
