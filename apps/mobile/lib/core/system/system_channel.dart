import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Android facts and settings pages behind the `ap/system` MethodChannel (`MainActivity.kt`).
/// Every call answers safely when there is no platform side (tests, iOS, desktop).
class SystemChannel {
  SystemChannel([MethodChannel? channel])
      : _channel = channel ?? const MethodChannel('ap/system');

  final MethodChannel _channel;

  /// `NotificationManager.canUseFullScreenIntent()` on Android 14+ (API 34); true elsewhere.
  Future<bool> canUseFullScreenIntent() async {
    try {
      return await _channel.invokeMethod<bool>('canUseFullScreenIntent') ??
          true;
    } catch (_) {
      return true;
    }
  }

  /// Opens `Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT` for this app. False when the
  /// page could not be opened.
  Future<bool> openFullScreenIntentSettings() async {
    try {
      return await _channel.invokeMethod<bool>(
            'openFullScreenIntentSettings',
          ) ??
          false;
    } catch (_) {
      return false;
    }
  }

  /// Opens the phone's date and time settings (`Settings.ACTION_DATE_SETTINGS`), for
  /// `clock_drift`. False when the page could not be opened.
  Future<bool> openDateSettings() async {
    try {
      return await _channel.invokeMethod<bool>('openDateSettings') ?? false;
    } catch (_) {
      return false;
    }
  }
}

/// Tests override it with a [SystemChannel] on a mock channel.
final systemChannelProvider = Provider<SystemChannel>((ref) => SystemChannel());

/// Name used by the error flows (T-MOB-73).
class AppSettings {
  const AppSettings._();
  static Future<bool> openDateSettings([SystemChannel? c]) =>
      (c ?? SystemChannel()).openDateSettings();
}
