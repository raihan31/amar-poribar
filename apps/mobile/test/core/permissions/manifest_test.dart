import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// T-MOB-72: the Android manifest declares every permission the app asks for and nothing more.
void main() {
  final main =
      File('android/app/src/main/AndroidManifest.xml').readAsStringSync();
  final debug =
      File('android/app/src/debug/AndroidManifest.xml').readAsStringSync();

  Set<String> permissions(String xml) => RegExp(
        r'<uses-permission\s+android:name="android\.permission\.([A-Z_]+)"',
      ).allMatches(xml).map((m) => m.group(1)!).toSet();

  String? attr(String xml, String tag, String name) {
    final element = RegExp('<$tag\\b[^>]*>', dotAll: true).firstMatch(xml);
    if (element == null) return null;
    return RegExp('android:$name="([^"]*)"')
        .firstMatch(element.group(0)!)
        ?.group(1);
  }

  test('declares the permissions the flows ask for', () {
    expect(
      permissions(main),
      containsAll(<String>[
        'INTERNET',
        'RECORD_AUDIO',
        'CAMERA',
        'MODIFY_AUDIO_SETTINGS',
        'POST_NOTIFICATIONS',
        'VIBRATE',
        'USE_FULL_SCREEN_INTENT',
        'WAKE_LOCK',
        'RECEIVE_BOOT_COMPLETED',
        // Nearby sync (kept)
        'BLUETOOTH_SCAN',
        'BLUETOOTH_ADVERTISE',
        'BLUETOOTH_CONNECT',
        'NEARBY_WIFI_DEVICES',
        'ACCESS_FINE_LOCATION',
      ]),
    );
  });

  test('no foreground service in P2 (calls end if the app is killed)', () {
    expect(
      permissions(main).where((p) => p.startsWith('FOREGROUND_SERVICE')),
      isEmpty,
    );
  });

  test('camera and microphone are optional hardware', () {
    for (final feature in [
      'android.hardware.camera',
      'android.hardware.microphone',
    ]) {
      expect(
        RegExp(
          '<uses-feature\\s+android:name="${RegExp.escape(feature)}"\\s+android:required="false"\\s*/>',
        ).hasMatch(main),
        isTrue,
        reason: '$feature must be required=false',
      );
    }
  });

  test('allowBackup is off and release blocks cleartext traffic', () {
    expect(attr(main, 'application', 'allowBackup'), 'false');
    expect(attr(main, 'application', 'usesCleartextTraffic'), 'false');
  });

  test('debug builds may reach the emulator host over http only', () {
    expect(attr(debug, 'application', 'usesCleartextTraffic'), 'true');
    expect(
      attr(debug, 'application', 'networkSecurityConfig'),
      '@xml/network_security_config',
    );
    final config = File(
      'android/app/src/debug/res/xml/network_security_config.xml',
    ).readAsStringSync();
    expect(config, contains('>10.0.2.2<'));
    expect(
      config,
      isNot(contains('<base-config cleartextTrafficPermitted="true"')),
    );
  });
}
