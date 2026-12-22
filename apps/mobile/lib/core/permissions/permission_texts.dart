import 'package:flutter/material.dart';

import '../../l10n/gen/app_localizations.dart';

/// What the app may ask for (T-MOB-72). Each kind maps to one explainer and to the Android
/// permissions of the running version (see `PermissionGate`).
enum PermissionKind {
  microphone,
  camera,
  notifications,
  nearby,
  fullScreenIntent,
}

/// Icon and copy of the explainer sheet for one [PermissionKind].
class PermissionTexts {
  const PermissionTexts({
    required this.icon,
    required this.title,
    required this.body,
  });

  final IconData icon;
  final String title;

  /// One plain Bangla sentence: why the app needs it, at the moment it is needed.
  final String body;
}

PermissionTexts permissionTexts(PermissionKind kind, AppLocalizations l10n) =>
    switch (kind) {
      PermissionKind.microphone => PermissionTexts(
          icon: Icons.mic,
          title: l10n.perm_microphone_title,
          body: l10n.perm_microphone_body,
        ),
      PermissionKind.camera => PermissionTexts(
          icon: Icons.videocam,
          title: l10n.perm_camera_title,
          body: l10n.perm_camera_body,
        ),
      PermissionKind.notifications => PermissionTexts(
          icon: Icons.notifications_active,
          title: l10n.perm_notifications_title,
          body: l10n.perm_notifications_body,
        ),
      PermissionKind.nearby => PermissionTexts(
          icon: Icons.bluetooth,
          title: l10n.perm_nearby_title,
          body: l10n.perm_nearby_body,
        ),
      PermissionKind.fullScreenIntent => PermissionTexts(
          icon: Icons.call,
          title: l10n.perm_fullScreen_title,
          body: l10n.perm_fullScreen_body,
        ),
    };
