import 'package:amar_poribar/app/offline_banner.dart';
import 'package:amar_poribar/core/system/system_channel.dart';
import 'package:amar_poribar/data/sync/sync_state.dart';
import 'package:amar_poribar/ui/banner_strip.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../helpers/pump_app.dart';

void main() {
  testWidgets('hidden while online, shown when syncState is offline',
      (t) async {
    await pumpApp(t, const Scaffold(body: AppBanners()));
    expect(find.byType(BannerStrip), findsNothing);
    final c = ProviderScope.containerOf(t.element(find.byType(AppBanners)));
    c.read(syncStateProvider.notifier).wentOffline();
    await t.pump();
    expect(find.text('ইন্টারনেট নেই। হিসাব ফোনেই থাকছে।'), findsOneWidget);
    c.read(syncStateProvider.notifier).succeeded(DateTime.utc(2026));
    await t.pump();
    expect(find.byType(BannerStrip), findsNothing);
  });

  testWidgets('family_suspended shows the view-only banner', (t) async {
    await pumpApp(t, const Scaffold(body: AppBanners()));
    final c = ProviderScope.containerOf(t.element(find.byType(AppBanners)));
    c.read(familySuspendedProvider.notifier).state = true;
    await t.pump();
    expect(find.text('এই পরিবারের হিসাব এখন শুধু দেখা যাবে।'), findsOneWidget);
  });

  testWidgets('clock_drift dialog opens the date settings', (t) async {
    final calls = <String>[];
    const ch = MethodChannel('ap/system');
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(ch, (m) async {
      calls.add(m.method);
      return true;
    });
    addTearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(ch, null);
    });
    await pumpApp(
      t,
      Scaffold(
        body: Consumer(
          builder: (context, ref, _) => TextButton(
            onPressed: () => showClockDriftDialog(context, ref),
            child: const Text('go'),
          ),
        ),
      ),
      overrides: [systemChannelProvider.overrideWithValue(SystemChannel(ch))],
    );
    await t.tap(find.text('go'));
    await t.pumpAndSettle();
    expect(find.text('সেটিংসে যান'), findsOneWidget);
    await t.tap(find.text('সেটিংসে যান'));
    await t.pumpAndSettle();
    expect(calls, ['openDateSettings']);
  });
}
