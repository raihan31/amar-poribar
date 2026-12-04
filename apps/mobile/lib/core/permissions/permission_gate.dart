import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:permission_handler/permission_handler.dart';

import '../../ui/permission_explainer.dart';
import '../l10n/l10n_x.dart';
import 'permission_texts.dart';

export 'permission_texts.dart' show PermissionKind;

/// Outcome of [PermissionGate.ensure]. Callers keep a working fallback for anything but
/// [granted]: camera → audio-only call, microphone → text only, notifications → in-app inbox and
/// foreground polling (FR-NOTIF-08), nearby → no device-to-device sync.
enum PermissionResult {
  granted,

  /// Not now: the explainer will be shown again the next time it is needed.
  denied,

  /// The system will not ask again; the user was offered the app settings.
  permanentlyDenied;

  bool get isGranted => this == granted;
}

/// Platform channel `ap/system` (see `MainActivity.kt`).
const _system = MethodChannel('ap/system');

Future<int> _systemSdkInt() async {
  try {
    return await _system.invokeMethod<int>('sdkInt') ?? 0;
  } catch (_) {
    return 0; // not Android (or no channel in tests): the oldest-version permission set
  }
}

Future<bool> _systemCanUseFullScreenIntent() async {
  try {
    return await _system.invokeMethod<bool>('canUseFullScreenIntent') ?? true;
  } catch (_) {
    return true;
  }
}

Future<bool> _systemRequestFullScreenIntent() async =>
    await FlutterLocalNotificationsPlugin()
        .resolvePlatformSpecificImplementation<
            AndroidFlutterLocalNotificationsPlugin>()
        ?.requestFullScreenIntentPermission() ??
    true;

/// The only place that asks Android for a runtime permission (T-MOB-72, FR-VIDEO-09,
/// FR-VNOTE-01). Always explains first in Bangla, then shows the system dialog; when the system
/// will not ask again it offers "সেটিংসে গিয়ে অনুমতি দিন" with `openAppSettings()`.
class PermissionGate {
  PermissionGate({
    Future<int> Function()? androidSdk,
    Future<bool> Function()? canUseFullScreenIntent,
    Future<bool> Function()? requestFullScreenIntent,
  })  : _androidSdk = androidSdk ?? _systemSdkInt,
        _canUseFullScreenIntent =
            canUseFullScreenIntent ?? _systemCanUseFullScreenIntent,
        _requestFullScreenIntent =
            requestFullScreenIntent ?? _systemRequestFullScreenIntent;

  final Future<int> Function() _androidSdk;
  final Future<bool> Function() _canUseFullScreenIntent;
  final Future<bool> Function() _requestFullScreenIntent;

  /// Android permissions behind [kind] on the running Android version ([sdk] 0 = unknown).
  static List<Permission> permissionsFor(PermissionKind kind, int sdk) =>
      switch (kind) {
        PermissionKind.microphone => const [Permission.microphone],
        PermissionKind.camera => const [Permission.camera],
        PermissionKind.notifications => const [Permission.notification],
        // Nearby Connections: Bluetooth runtime permissions from Android 12, nearby Wi-Fi devices
        // from 13 (both neverForLocation); location before 13 (manifest maxSdkVersion 32).
        PermissionKind.nearby => [
            if (sdk >= 31) ...const [
              Permission.bluetoothScan,
              Permission.bluetoothAdvertise,
              Permission.bluetoothConnect,
            ],
            if (sdk >= 33)
              Permission.nearbyWifiDevices
            else
              Permission.location,
          ],
        PermissionKind.fullScreenIntent => const [],
      };

  static bool _ok(PermissionStatus s) =>
      s.isGranted || s.isLimited || s.isProvisional;

  /// Makes sure [kind] is allowed, asking the person if needed. Never throws.
  Future<PermissionResult> ensure(
    PermissionKind kind,
    BuildContext context,
  ) async {
    if (kind == PermissionKind.fullScreenIntent) {
      return _ensureFullScreenIntent(context);
    }
    final perms = permissionsFor(kind, await _androidSdk());
    final before = [for (final p in perms) await p.status];
    if (before.every(_ok)) return PermissionResult.granted;
    if (!context.mounted) return PermissionResult.denied;

    if (before.any((s) => s.isPermanentlyDenied)) {
      await _offerSettings(kind, context);
      return PermissionResult.permanentlyDenied;
    }
    if (!await _explain(kind, context)) return PermissionResult.denied;

    final after = await perms.request();
    if (after.values.every(_ok)) return PermissionResult.granted;
    if (after.values.any((s) => s.isPermanentlyDenied)) {
      if (context.mounted) await _offerSettings(kind, context);
      return PermissionResult.permanentlyDenied;
    }
    return PermissionResult.denied;
  }

  Future<PermissionResult> _ensureFullScreenIntent(BuildContext context) async {
    if (await _canUseFullScreenIntent()) return PermissionResult.granted;
    if (!context.mounted) return PermissionResult.denied;
    if (!await _explain(PermissionKind.fullScreenIntent, context)) {
      return PermissionResult.denied;
    }
    // Android 14+ opens the system "full-screen notifications" page.
    return await _requestFullScreenIntent()
        ? PermissionResult.granted
        : PermissionResult.denied;
  }

  /// Explainer sheet: icon, one sentence, big "অনুমতি দিন", quiet "এখন নয়". True when allowed.
  Future<bool> _explain(PermissionKind kind, BuildContext context) async {
    final l10n = context.l10n;
    final texts = permissionTexts(kind, l10n);
    final allowed = await PermissionExplainer.show<bool>(
      context,
      PermissionExplainer(
        icon: texts.icon,
        title: texts.title,
        body: texts.body,
        allowLabel: l10n.perm_allow,
        laterLabel: l10n.perm_later,
        onAllow: () => Navigator.of(context).pop(true),
        onLater: () => Navigator.of(context).pop(false),
      ),
    );
    return allowed ?? false;
  }

  /// Permanently denied: "সেটিংসে গিয়ে অনুমতি দিন" with a button that opens the app settings.
  Future<void> _offerSettings(PermissionKind kind, BuildContext context) async {
    final l10n = context.l10n;
    final texts = permissionTexts(kind, l10n);
    final open = await PermissionExplainer.show<bool>(
      context,
      PermissionExplainer(
        icon: texts.icon,
        title: texts.title,
        body: l10n.perm_settings_body,
        allowLabel: l10n.perm_openSettings,
        laterLabel: l10n.perm_later,
        onAllow: () => Navigator.of(context).pop(true),
        onLater: () => Navigator.of(context).pop(false),
      ),
    );
    if (open ?? false) await openAppSettings();
  }
}

/// App-wide gate; tests override it.
final permissionGateProvider =
    Provider<PermissionGate>((ref) => PermissionGate());
