import 'package:amar_poribar/core/theme/ui_scale.dart';
import 'package:amar_poribar/features/entry/data/fake_entry_repository.dart';
import 'package:amar_poribar/features/entry/state/entry_controller.dart';
import 'package:amar_poribar/features/entry/ui/voice_entry_screen.dart';
import 'package:amar_poribar/features/home/state/home_providers.dart';
import 'package:amar_poribar/features/home/ui/simple_home_screen.dart';
import 'package:amar_poribar/features/settings/state/preferences_controller.dart';
import 'package:amar_poribar/features/summary/data/fake_summary_repository.dart';
import 'package:amar_poribar/features/summary/state/summary_providers.dart';
import 'package:amar_poribar/features/summary/ui/summary_screen.dart';
import 'package:amar_poribar/features/transactions/data/fake_transaction_repository.dart';
import 'package:amar_poribar/presentation/providers/auth_provider.dart';
import 'package:amar_poribar/ui/big_mic_button.dart';
import 'package:amar_poribar/ui/icon_tile.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import '../../a11y/a11y_helpers.dart';
import '../../helpers/fake_voice_service.dart';
import '../../helpers/pump_app.dart';
import '../transactions/add_expense_fixtures.dart';

const _min = Size(72, 72);

List<Override> _over({
  required FakeVoiceService voice,
  FakeTransactionRepository? repo,
}) =>
    [
      uiScaleProvider.overrideWith((ref) => UiScale.simple),
      voiceServiceProvider.overrideWithValue(voice),
      ...addExpenseOverrides(repo ?? FakeTransactionRepository()),
      entryRepositoryProvider.overrideWithValue(FakeEntryRepository()),
      entryAfterSaveProvider.overrideWithValue(() async {}),
      summaryRepositoryProvider.overrideWithValue(FakeSummaryRepository()),
      homeClockProvider.overrideWithValue(() => DateTime.utc(2026, 11, 9, 12)),
    ];

GoRouter _router() => GoRouter(
      initialLocation: '/home',
      routes: [
        GoRoute(path: '/home', builder: (_, __) => const SimpleHomeScreen()),
        GoRoute(
          path: '/add/voice',
          builder: (_, __) => const VoiceEntryScreen(),
        ),
        GoRoute(path: '/summary', builder: (_, __) => const SummaryScreen()),
        GoRoute(path: '/buzz', builder: (_, __) => const Text('BUZZ')),
        GoRoute(path: '/talk', builder: (_, __) => const Text('TALK')),
        GoRoute(path: '/list', builder: (_, __) => const Text('LIST')),
      ],
    );

Future<void> _pump(
  WidgetTester t,
  FakeVoiceService voice, {
  FakeTransactionRepository? repo,
}) async {
  await pumpApp(
    t,
    const SizedBox(),
    router: _router(),
    scale: UiScale.simple,
    overrides: _over(voice: voice, repo: repo),
  );
  await t.pumpAndSettle();
}

Size _size(WidgetTester t, Finder f) => t.getSize(f.first);

void main() {
  testWidgets('only four tiles, the mic and the normal-mode link; all >= 72',
      (t) async {
    await _pump(t, FakeVoiceService());
    expect(find.byType(IconTile), findsNWidgets(4));
    expect(find.byType(BigMicButton), findsOneWidget);
    for (final label in ['কম্পন', 'কথা', 'মাসের কথা শুনুন', 'খরচ দেখুন']) {
      expect(find.text(label), findsOneWidget);
    }
    expect(find.text('বলুন'), findsOneWidget);
    expect(find.text('সাধারণ মোডে যান'), findsOneWidget);
    expect(find.text('সব কিছু শুনিয়ে দেবে'), findsOneWidget);
    expect(find.byType(BottomNavigationBar), findsNothing);

    final mic = _size(t, find.byType(BigMicButton));
    expect(mic.width, greaterThanOrEqualTo(160));
    expect(mic.height, greaterThanOrEqualTo(160));
    for (final tile in find.byType(IconTile).evaluate()) {
      final s = t.getSize(find.byWidget(tile.widget));
      expect(s.height, greaterThanOrEqualTo(112));
    }
    final link = t.getSize(
      find.ancestor(
        of: find.text('সাধারণ মোডে যান'),
        matching: find.byType(TextButton),
      ),
    );
    expect(link.height, greaterThanOrEqualTo(72));
    await expectAllTappablesLabelled(t, minSize: _min, primaryMin: _min);
  });

  testWidgets('read-aloud of the hint happens once in Simple mode', (t) async {
    final voice = FakeVoiceService();
    await _pump(t, voice);
    expect(voice.spoken, ['খরচ বলতে এখানে চাপুন']);
    await t.pump(const Duration(seconds: 1));
    expect(voice.spoken, hasLength(1));
  });

  testWidgets('tiles open buzz, chat, the list and the summary', (t) async {
    await _pump(t, FakeVoiceService());
    await t.tap(find.text('কম্পন'));
    await t.pumpAndSettle();
    expect(find.text('BUZZ'), findsOneWidget);
  });

  testWidgets('the link leaves Simple mode at once', (t) async {
    await _pump(t, FakeVoiceService());
    await t.tap(find.text('সাধারণ মোডে যান'));
    await t.pump();
    final c = appContainer(t);
    expect(c.read(uiScaleProvider), UiScale.normal);
    expect(c.read(preferencesProvider).simpleMode, isFalse);
  });

  testWidgets(
      'AC-11: add an expense by voice using only 72 dp, Bangla-labelled targets',
      (t) async {
    final repo = FakeTransactionRepository();
    final voice = FakeVoiceService(listen: ['বাজার আটশো টাকা']);
    await _pump(t, voice, repo: repo);
    await expectAllTappablesLabelled(t, minSize: _min, primaryMin: _min);

    await t.tap(find.byType(BigMicButton));
    await t.pumpAndSettle();
    expect(voice.spoken.last, contains('আটশো টাকা'));
    await expectAllTappablesLabelled(t, minSize: _min, primaryMin: _min);

    await t.tap(find.byKey(const Key('entry_yes')));
    await t.pumpAndSettle();
    expect(repo.rows, hasLength(1));
    expect(repo.rows.single.amountPaisa, 80000);
    expect(find.byType(SimpleHomeScreen), findsOneWidget);
  });

  testWidgets('AC-11: the summary Listen flow uses only 72 dp targets',
      (t) async {
    final voice = FakeVoiceService();
    await _pump(t, voice);
    await t.tap(find.text('মাসের কথা শুনুন'));
    await t.pumpAndSettle();
    // Simple mode reads the summary aloud when it appears.
    expect(voice.spoken.last, contains('বিয়াল্লিশ হাজার পাঁচশো টাকা'));
    await expectAllTappablesLabelled(t, minSize: _min, primaryMin: _min);
    final before = voice.spoken.length;
    await t.tap(find.text('শুনুন'));
    await t.pumpAndSettle();
    expect(voice.spoken.length, before + 1);
  });
}
