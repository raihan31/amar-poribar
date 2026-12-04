import 'package:flutter/material.dart';

import '../../../core/permissions/permission_gate.dart';
import '../../../data/database/local_store.dart';

const pushAskedKey = 'push_permission_asked';

/// Asks for `POST_NOTIFICATIONS` (Android 13+) once, the first time after login, through the
/// [PermissionGate] explainer (T-MOB-72). Returns true when the permission is granted. When it is
/// not, the app keeps the in-app inbox and foreground polling (FR-NOTIF-08).
Future<bool> askPushPermissionOnce(
  BuildContext context,
  LocalStore store, {
  PermissionGate? gate,
}) async {
  if (await store.getMeta(pushAskedKey) != null) return false;
  if (!context.mounted) return false;
  final result = await (gate ?? PermissionGate())
      .ensure(PermissionKind.notifications, context);
  await store.setMeta(pushAskedKey, '1');
  return result.isGranted;
}
