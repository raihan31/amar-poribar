import 'package:amar_poribar/app/buzz_wiring.dart';
import 'package:amar_poribar/core/system/system_channel.dart';
import 'package:amar_poribar/features/buzz/state/buzz_providers.dart';
import 'package:amar_poribar/features/buzz/state/incoming_providers.dart';
import 'package:amar_poribar/features/buzz/ui/full_screen_guide.dart';
import 'package:amar_poribar/features/buzz/ui/incoming_buzz_screen.dart';
import 'package:amar_poribar/presentation/providers/auth_provider.dart';
import 'package:amar_poribar/presentation/providers/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/fake_voice_service.dart';
import '../../helpers/pump_app.dart';

class _Opener extends StatelessWidget {
  const _Opener();

  @override
  Widget build(BuildContext context) => Scaffold(
        body: Center(
          child: TextButton(
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) => const IncomingBuzzScreen(nudgeId: 'n1'),
              ),
            ),
            child: const Text('open'),
          ),
        ),
      );
}

FakeNudgeRepository _repo() => FakeNudgeRepository()
  ..received['n1'] = const IncomingNudge(
    nudgeId: 'n1',
    fromUserId: 'u-abbu',
    phraseText: 'খেতে আসুন',
  );

class _Sys extends SystemChannel {
  _Sys(this.can);
  final bool can;
  int opened = 0;

  @override
  Future<bool> canUseFullScreenIntent() async => can;

  @override
  Future<bool> openFullScreenIntentSettings() async {
    opened++;
    return true;
  }
}

Future<FakeNudgeRepository> _open(
  WidgetTester t, {
  FakeNudgeRepository? repo,
  bool quiet = false,
  bool canFullScreen = true,
  List<String>? cancelled,
  List<String>? dialed,
  String? phone,
  Widget screen = const _Opener(),
}) async {
  final r = repo ?? _repo();
  await pumpApp(
    t,
    screen,
    overrides: [
      nudgeRepositoryProvider.overrideWithValue(r),
      quietNowProvider.overrideWithValue(() => quiet),
      systemChannelProvider.overrideWithValue(_Sys(canFullScreen)),
      buzzNotificationCancelProvider.overrideWithValue(
        (id) async => cancelled?.add(id),
      ),
      dialerProvider.overrideWithValue((n) async => dialed?.add(n)),
      memberPhoneProvider.overrideWith((ref, id) async => phone),
    ],
  );
  if (screen is _Opener) {
    await t.tap(find.text('open'));
  }
  await t.pump();
  await t.pump(const Duration(milliseconds: 50));
  return r;
}

FakeVoiceService _voice(WidgetTester t) =>
    appContainer(t).read(voiceServiceProvider) as FakeVoiceService;

const _guide = 'পর্দা বন্ধ থাকলেও কম্পন দেখতে অনুমতি দিন';

void main() {
  testWidgets('strings match the board', (t) async {
    await _open(t);
    expect(find.text('খেতে আসুন'), findsOneWidget);
    expect(find.text('"খেতে আসুন" বলা হচ্ছে'), findsOneWidget);
    expect(find.text('আসছি'), findsOneWidget);
    expect(find.text('পরে বলছি'), findsOneWidget);
    expect(find.text('ফোন করি'), findsOneWidget);
    final phrase = t.widget<Text>(find.byKey(const Key('incoming-phrase')));
    expect(phrase.style?.fontSize, 44);
    expect(phrase.style?.fontWeight, FontWeight.w700);
    expect(t.getSize(find.byKey(const Key('incoming-coming'))).height, 80);
    expect(t.getSize(find.byKey(const Key('incoming-later'))).height, 64);
  });

  testWidgets('on open: seen, spoken once, notification cancelled', (t) async {
    final cancelled = <String>[];
    final r = await _open(t, cancelled: cancelled);
    await t.pump(const Duration(seconds: 1));
    expect(r.seen, ['n1']);
    expect(_voice(t).spoken, ['খেতে আসুন']);
    expect(cancelled, ['n1']);
  });

  testWidgets('quiet hours: no speech', (t) async {
    await _open(t, quiet: true);
    expect(_voice(t).spoken, isEmpty);
  });

  testWidgets('"আসছি" replies coming and pops', (t) async {
    final r = await _open(t);
    await t.tap(find.byKey(const Key('incoming-coming')));
    await t.pumpAndSettle(const Duration(milliseconds: 100));
    expect(r.replies, [('n1', NudgeReply.coming)]);
    expect(find.byType(IncomingBuzzScreen), findsNothing);
    expect(find.text('open'), findsOneWidget);
  });

  testWidgets('"পরে বলছি" replies later', (t) async {
    final r = await _open(t);
    await t.tap(find.byKey(const Key('incoming-later')));
    await t.pumpAndSettle(const Duration(milliseconds: 100));
    expect(r.replies, [('n1', NudgeReply.later)]);
  });

  testWidgets('"ফোন করি" dials a known number', (t) async {
    final dialed = <String>[];
    final r = await _open(t, dialed: dialed, phone: '+8801700000000');
    await t.tap(find.byKey(const Key('incoming-call')));
    await t.pumpAndSettle(const Duration(milliseconds: 100));
    expect(r.replies, [('n1', NudgeReply.call)]);
    expect(dialed, ['+8801700000000']);
  });

  testWidgets('"ফোন করি" without a number does not dial', (t) async {
    final dialed = <String>[];
    await _open(t, dialed: dialed);
    await t.tap(find.byKey(const Key('incoming-call')));
    await t.pumpAndSettle(const Duration(milliseconds: 100));
    expect(dialed, isEmpty);
  });

  testWidgets('the rings pulse, and stand still with reduce motion', (t) async {
    await _open(t);
    expect(find.byKey(const Key('incoming-pulse-animating')), findsOneWidget);
    t.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(disableAnimations: true);
    addTearDown(t.platformDispatcher.clearAccessibilityFeaturesTestValue);
    await t.pump();
    expect(find.byKey(const Key('incoming-pulse-static')), findsOneWidget);
    expect(find.byKey(const Key('incoming-pulse-animating')), findsNothing);
  });

  testWidgets('an unknown buzz shows a plain message', (t) async {
    await _open(t, repo: FakeNudgeRepository());
    expect(find.text('এই কম্পনটি আর নেই।'), findsOneWidget);
  });

  group('permission guide', () {
    Future<void> pumpGuide(WidgetTester t, {required bool can}) async {
      await _open(
        t,
        canFullScreen: can,
        screen: const Column(
          children: [
            FullScreenGuideStrip(),
            Expanded(child: IncomingBuzzScreen(nudgeId: 'n1')),
          ],
        ),
      );
      await t.pump(const Duration(milliseconds: 50));
    }

    testWidgets('permission granted: no guide', (t) async {
      await pumpGuide(t, can: true);
      expect(find.text(_guide), findsNothing);
    });

    testWidgets('withheld: shown after the first buzz, once', (t) async {
      await pumpGuide(t, can: false);
      expect(find.text(_guide), findsOneWidget);
      await t.tap(find.text('অনুমতি দিন'));
      await t.pump(const Duration(milliseconds: 50));
      await t.pump(const Duration(milliseconds: 50));
      expect(find.text(_guide), findsNothing);
      final sys = appContainer(t).read(systemChannelProvider) as _Sys;
      expect(sys.opened, 1);
      expect(
        await appContainer(t)
            .read(localStoreProvider)
            .getMeta('fsi_guide_shown'),
        '1',
      );
      // A second buzz does not bring it back.
      await appContainer(t).read(fullScreenGuideProvider).noteReceived();
      await t.pump(const Duration(milliseconds: 50));
      expect(find.text(_guide), findsNothing);
    });
  });
}
