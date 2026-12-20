import 'package:amar_poribar/core/theme/ui_scale.dart';
import 'package:amar_poribar/data/api/api_exception.dart';
import 'package:amar_poribar/features/ask/data/ask_repository.dart';
import 'package:amar_poribar/features/ask/state/ask_controller.dart';
import 'package:amar_poribar/features/ask/ui/ask_screen.dart';
import 'package:amar_poribar/features/settings/state/ui_mode.dart';
import 'package:amar_poribar/presentation/providers/auth_provider.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../goldens/golden_config.dart';
import '../../helpers/fake_voice_service.dart';
import '../../helpers/pump_app.dart';

List<Override> _over(
  FakeAskRepository repo, {
  FakeVoiceService? voice,
  bool simple = false,
}) =>
    [
      askRepositoryProvider.overrideWithValue(repo),
      if (voice != null) voiceServiceProvider.overrideWithValue(voice),
      if (simple) uiModeProvider.overrideWithValue(UiScale.simple),
    ];

Future<void> _settle(WidgetTester t) async {
  await t.pump();
  await t.pump(const Duration(milliseconds: 50));
}

void main() {
  testWidgets('hold lifecycle: press listens, release stops, answer shows', (
    t,
  ) async {
    final voice = _Spy(listen: ['এই মাসে বাজারে কত খরচ হলো?']);
    final repo = FakeAskRepository();
    await pumpApp(t, const AskScreen(), overrides: _over(repo, voice: voice));
    await _settle(t);
    expect(find.text('চেপে ধরে বলুন'), findsOneWidget);

    final g = await t.startGesture(
      t.getCenter(find.byKey(const Key('ask_mic'))),
    );
    await t.pump(const Duration(milliseconds: 700));
    expect(voice.listens, 1);
    expect(find.text('শুনছি… ছেড়ে দিলে পাঠানো হবে'), findsOneWidget);
    await g.up();
    await _settle(t);
    expect(voice.stops, 1);
    expect(repo.asked, ['এই মাসে বাজারে কত খরচ হলো?']);
    expect(find.text('এই মাসে বাজারে কত খরচ হলো?'), findsOneWidget);
    expect(find.byKey(const Key('ask_answer')), findsOneWidget);
    expect(find.text('ব্যক্তিগত খরচ এখানে ধরা হয়নি।'), findsOneWidget);
  });

  testWidgets(
    'Simple mode speaks the answer by itself; listen button speaks too',
    (t) async {
      final voice = FakeVoiceService();
      final repo = FakeAskRepository();
      await pumpApp(
        t,
        const AskScreen(),
        overrides: _over(repo, voice: voice, simple: true),
      );
      await _settle(t);
      await t.tap(find.byKey(const Key('ask_chip_1')));
      await _settle(t);
      await _settle(t);
      expect(voice.spoken, [FakeAskRepository.sample.speechText]);
      expect(find.text('আবার শুনুন'), findsOneWidget);
      await t.tap(find.byKey(const Key('ask_listen')));
      await _settle(t);
      expect(voice.spoken.length, 2);
    },
  );

  testWidgets('normal mode does not speak until the listen button', (t) async {
    final voice = FakeVoiceService();
    await pumpApp(
      t,
      const AskScreen(),
      overrides: _over(FakeAskRepository(), voice: voice),
    );
    await _settle(t);
    await t.tap(find.byKey(const Key('ask_chip_0')));
    await _settle(t);
    expect(voice.spoken, isEmpty);
    expect(find.text('শুনুন'), findsOneWidget);
    await t.tap(find.byKey(const Key('ask_listen')));
    await _settle(t);
    expect(voice.spoken, [FakeAskRepository.sample.speechText]);
  });

  testWidgets('typing opens a text field and sends', (t) async {
    final repo = FakeAskRepository();
    await pumpApp(t, const AskScreen(), overrides: _over(repo));
    await _settle(t);
    await t.tap(find.byKey(const Key('ask_type')));
    await _settle(t);
    await t.enterText(find.byKey(const Key('ask_field')), 'বিদ্যুৎ বিল কত?');
    await t.tap(find.byKey(const Key('ask_send')));
    await _settle(t);
    expect(repo.asked, ['বিদ্যুৎ বিল কত?']);
  });

  testWidgets('plan_required shows the upgrade card', (t) async {
    final repo = FakeAskRepository(
      error: ApiException(402, 'plan', code: 'plan_required'),
    );
    await pumpApp(t, const AskScreen(), overrides: _over(repo));
    await _settle(t);
    await t.tap(find.byKey(const Key('ask_chip_0')));
    await _settle(t);
    expect(find.byKey(const Key('ask_upgrade')), findsOneWidget);
    expect(find.byKey(const Key('ask_answer')), findsNothing);
  });

  testWidgets('quota error shows a plain sentence', (t) async {
    final repo = FakeAskRepository(
      error: ApiException(429, 'quota', code: 'ai_quota'),
    );
    await pumpApp(t, const AskScreen(), overrides: _over(repo));
    await _settle(t);
    await t.tap(find.byKey(const Key('ask_chip_0')));
    await _settle(t);
    expect(find.byKey(const Key('ask_error')), findsOneWidget);
    expect(find.byKey(const Key('ask_upgrade')), findsNothing);
  });

  goldenScreen(
    'B5_ask',
    const AskScreen(),
    overrides: [askRepositoryProvider.overrideWithValue(FakeAskRepository())],
  );
}

class _Spy extends FakeVoiceService {
  _Spy({super.listen});
  int listens = 0;
  int stops = 0;

  @override
  Future<void> listen(
    void Function(String text) onResult, {
    void Function(String error)? onError,
  }) {
    listens++;
    return super.listen(onResult, onError: onError);
  }

  @override
  Future<void> stopListening() async => stops++;
}
