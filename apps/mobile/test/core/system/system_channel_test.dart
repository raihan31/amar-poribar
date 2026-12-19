import 'package:amar_poribar/core/system/system_channel.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('ap/system');
  final calls = <String>[];

  void mock(Future<Object?> Function(MethodCall) h) {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (c) {
      calls.add(c.method);
      return h(c);
    });
  }

  setUp(calls.clear);
  tearDown(
    () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null),
  );

  test('canUseFullScreenIntent reads the platform answer', () async {
    mock((_) async => false);
    expect(await SystemChannel().canUseFullScreenIntent(), isFalse);
    mock((_) async => true);
    expect(await SystemChannel().canUseFullScreenIntent(), isTrue);
    expect(calls, ['canUseFullScreenIntent', 'canUseFullScreenIntent']);
  });

  test('openFullScreenIntentSettings calls the platform and reports success',
      () async {
    mock((_) async => true);
    expect(await SystemChannel().openFullScreenIntentSettings(), isTrue);
    expect(calls, ['openFullScreenIntentSettings']);
  });

  test('without a platform side it never throws', () async {
    final c = SystemChannel(const MethodChannel('ap/none'));
    expect(await c.canUseFullScreenIntent(), isTrue);
    expect(await c.openFullScreenIntentSettings(), isFalse);
  });

  test('a failing platform call is treated as unavailable', () async {
    mock((_) async => throw PlatformException(code: 'x'));
    expect(await SystemChannel().canUseFullScreenIntent(), isTrue);
    expect(await SystemChannel().openFullScreenIntentSettings(), isFalse);
  });
}
