import 'package:amar_poribar/core/permissions/permission_gate.dart';
import 'package:amar_poribar/features/notifications/data/push_permission.dart';
import 'package:amar_poribar/presentation/providers/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:permission_handler_platform_interface/permission_handler_platform_interface.dart';
import 'package:plugin_platform_interface/plugin_platform_interface.dart';

import '../../helpers/pump_app.dart';

/// Records what the gate asks the platform for; [status] is the current state and [afterRequest]
/// what the system dialog answers.
class FakePermissionPlatform extends Fake
    with MockPlatformInterfaceMixin
    implements PermissionHandlerPlatform {
  final status = <Permission, PermissionStatus>{};
  final afterRequest = <Permission, PermissionStatus>{};
  final requested = <List<Permission>>[];
  int settingsOpened = 0;

  @override
  Future<PermissionStatus> checkPermissionStatus(Permission permission) async =>
      status[permission] ?? PermissionStatus.denied;

  @override
  Future<Map<Permission, PermissionStatus>> requestPermissions(
    List<Permission> permissions,
  ) async {
    requested.add(List.of(permissions));
    final out = {
      for (final p in permissions)
        p: afterRequest[p] ?? PermissionStatus.denied,
    };
    status.addAll(out);
    return out;
  }

  @override
  Future<bool> openAppSettings() async {
    settingsOpened++;
    return true;
  }
}

const allow = 'অনুমতি দিন';
const later = 'এখন নয়';
const settingsBody = 'সেটিংসে গিয়ে অনুমতি দিন।';
const openSettings = 'সেটিংস খুলুন';
const micBody =
    'ভয়েস পাঠাতে মাইক লাগবে। আপনার কথা শুধু যাদের পাঠাবেন তারা শুনবে।';

void main() {
  late FakePermissionPlatform platform;
  late BuildContext ctx;

  setUp(() {
    platform = FakePermissionPlatform();
    PermissionHandlerPlatform.instance = platform;
  });

  Future<void> pumpHost(WidgetTester t) => pumpApp(
        t,
        Scaffold(
          body: Builder(
            builder: (c) {
              ctx = c;
              return const SizedBox.expand();
            },
          ),
        ),
      );

  PermissionGate gate({int sdk = 34, bool fullScreen = false}) =>
      PermissionGate(
        androidSdk: () async => sdk,
        canUseFullScreenIntent: () async => fullScreen,
        requestFullScreenIntent: () async => true,
      );

  testWidgets('already granted: no explainer, no system prompt', (t) async {
    await pumpHost(t);
    platform.status[Permission.microphone] = PermissionStatus.granted;
    final result = gate().ensure(PermissionKind.microphone, ctx);
    await t.pumpAndSettle();
    expect(find.text(allow), findsNothing);
    expect(await result, PermissionResult.granted);
    expect(platform.requested, isEmpty);
  });

  testWidgets('explainer is shown before the system prompt', (t) async {
    await pumpHost(t);
    platform.afterRequest[Permission.microphone] = PermissionStatus.granted;
    final result = gate().ensure(PermissionKind.microphone, ctx);
    await t.pumpAndSettle();

    expect(find.text(micBody), findsOneWidget);
    expect(find.text(allow), findsOneWidget);
    expect(find.text(later), findsOneWidget);
    expect(platform.requested, isEmpty, reason: 'no system dialog yet');

    await t.tap(find.text(allow));
    await t.pumpAndSettle();
    expect(platform.requested, [
      [Permission.microphone],
    ]);
    expect(await result, PermissionResult.granted);
    expect(find.text(micBody), findsNothing);
  });

  testWidgets('"এখন নয়" returns denied without the system prompt', (t) async {
    await pumpHost(t);
    final result = gate().ensure(PermissionKind.camera, ctx);
    await t.pumpAndSettle();
    expect(find.text('ভিডিওর জন্য ক্যামেরা লাগবে।'), findsOneWidget);
    await t.tap(find.text(later));
    await t.pumpAndSettle();
    expect(await result, PermissionResult.denied);
    expect(platform.requested, isEmpty);
  });

  testWidgets('denied once: the explainer shows again next time', (t) async {
    await pumpHost(t);
    platform.afterRequest[Permission.notification] = PermissionStatus.denied;
    final g = gate();

    final first = g.ensure(PermissionKind.notifications, ctx);
    await t.pumpAndSettle();
    expect(find.text('কম্পন ও বাজেটের খবর পেতে অনুমতি দিন।'), findsOneWidget);
    await t.tap(find.text(allow));
    await t.pumpAndSettle();
    expect(await first, PermissionResult.denied);
    expect(find.text(settingsBody), findsNothing);

    final second = g.ensure(PermissionKind.notifications, ctx);
    await t.pumpAndSettle();
    expect(find.text('কম্পন ও বাজেটের খবর পেতে অনুমতি দিন।'), findsOneWidget);
    await t.tap(find.text(later));
    await t.pumpAndSettle();
    expect(await second, PermissionResult.denied);
  });

  testWidgets('permanent denial after the prompt offers app settings',
      (t) async {
    await pumpHost(t);
    platform.afterRequest[Permission.microphone] =
        PermissionStatus.permanentlyDenied;
    final result = gate().ensure(PermissionKind.microphone, ctx);
    await t.pumpAndSettle();
    await t.tap(find.text(allow));
    await t.pumpAndSettle();

    expect(find.text(settingsBody), findsOneWidget);
    await t.tap(find.text(openSettings));
    await t.pumpAndSettle();
    expect(platform.settingsOpened, 1);
    expect(await result, PermissionResult.permanentlyDenied);
  });

  testWidgets('already permanently denied: settings sheet, no system prompt',
      (t) async {
    await pumpHost(t);
    platform.status[Permission.camera] = PermissionStatus.permanentlyDenied;
    final result = gate().ensure(PermissionKind.camera, ctx);
    await t.pumpAndSettle();
    expect(find.text(settingsBody), findsOneWidget);
    expect(find.text(later), findsOneWidget);
    await t.tap(find.text(later));
    await t.pumpAndSettle();
    expect(platform.settingsOpened, 0);
    expect(platform.requested, isEmpty);
    expect(await result, PermissionResult.permanentlyDenied);
  });

  group('nearby asks for the permissions of the running Android version', () {
    Future<List<Permission>> asked(WidgetTester t, int sdk) async {
      await pumpHost(t);
      for (final p in Permission.values) {
        platform.afterRequest[p] = PermissionStatus.granted;
      }
      final result = gate(sdk: sdk).ensure(PermissionKind.nearby, ctx);
      await t.pumpAndSettle();
      await t.tap(find.text(allow));
      await t.pumpAndSettle();
      expect(await result, PermissionResult.granted);
      return platform.requested.single;
    }

    testWidgets('Android 13+: Bluetooth and nearby Wi-Fi, no location',
        (t) async {
      expect(await asked(t, 33), [
        Permission.bluetoothScan,
        Permission.bluetoothAdvertise,
        Permission.bluetoothConnect,
        Permission.nearbyWifiDevices,
      ]);
    });

    testWidgets('Android 12: Bluetooth and location', (t) async {
      expect(await asked(t, 31), [
        Permission.bluetoothScan,
        Permission.bluetoothAdvertise,
        Permission.bluetoothConnect,
        Permission.location,
      ]);
    });

    testWidgets('Android 11 and older: location only', (t) async {
      expect(await asked(t, 30), [Permission.location]);
    });
  });

  testWidgets('full-screen intent: granted skips the explainer', (t) async {
    await pumpHost(t);
    final result =
        gate(fullScreen: true).ensure(PermissionKind.fullScreenIntent, ctx);
    await t.pumpAndSettle();
    expect(find.text(allow), findsNothing);
    expect(await result, PermissionResult.granted);
  });

  testWidgets('full-screen intent: explainer, then the system screen',
      (t) async {
    await pumpHost(t);
    var asked = 0;
    final g = PermissionGate(
      androidSdk: () async => 34,
      canUseFullScreenIntent: () async => false,
      requestFullScreenIntent: () async {
        asked++;
        return true;
      },
    );
    final result = g.ensure(PermissionKind.fullScreenIntent, ctx);
    await t.pumpAndSettle();
    expect(asked, 0);
    await t.tap(find.text(allow));
    await t.pumpAndSettle();
    expect(asked, 1);
    expect(await result, PermissionResult.granted);
  });

  group('push permission (T-MOB-34) goes through the gate', () {
    testWidgets('asks once, the first time after login', (t) async {
      await pumpHost(t);
      final store = appContainer(t).read(localStoreProvider);
      platform.afterRequest[Permission.notification] = PermissionStatus.granted;

      final first = askPushPermissionOnce(ctx, store, gate: gate());
      await t.pumpAndSettle();
      expect(find.text('কম্পন ও বাজেটের খবর পেতে অনুমতি দিন।'), findsOneWidget);
      await t.tap(find.text(allow));
      await t.pumpAndSettle();
      expect(await first, isTrue);

      final second = askPushPermissionOnce(ctx, store, gate: gate());
      await t.pumpAndSettle();
      expect(find.text(allow), findsNothing);
      expect(await second, isFalse);
      expect(platform.requested, hasLength(1));
    });
  });
}
