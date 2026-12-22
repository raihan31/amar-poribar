import 'dart:ui' show Tristate;

import 'package:amar_poribar/core/theme/ui_scale.dart';
import 'package:amar_poribar/core/vibration/vibration_engine.dart';
import 'package:amar_poribar/features/buzz/state/buzz_providers.dart';
import 'package:amar_poribar/features/buzz/ui/buzz_screen.dart';
import 'package:amar_poribar/features/presence/data/presence_repository.dart';
import 'package:amar_poribar/features/presence/state/presence_provider.dart';
import 'package:amar_poribar/presentation/providers/auth_provider.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/fake_voice_service.dart';
import '../../helpers/pump_app.dart';

/// Opens screen 2 from a stand-in page so a successful send can pop back to it.
class _Opener extends StatelessWidget {
  const _Opener(this.args);
  final BuzzArgs args;

  @override
  Widget build(BuildContext context) => Scaffold(
        body: Center(
          child: TextButton(
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute<void>(builder: (_) => BuzzScreen(args: args)),
            ),
            child: const Text('open'),
          ),
        ),
      );
}

Future<FakeNudgeRepository> _open(
  WidgetTester t, {
  BuzzArgs args = const BuzzArgs(),
  FakeNudgeRepository? repo,
  FakePresenceRepository? presence,
  UiScale scale = UiScale.normal,
}) async {
  final r = repo ?? FakeNudgeRepository();
  await pumpApp(
    t,
    _Opener(args),
    overrides: [
      nudgeRepositoryProvider.overrideWithValue(r),
      if (presence != null)
        presenceRepositoryProvider.overrideWithValue(presence),
      uiScaleProvider.overrideWith((ref) => scale),
    ],
  );
  await t.tap(find.text('open'));
  await t.pumpAndSettle();
  return r;
}

bool _selected(WidgetTester t, String label) =>
    t
        .getSemantics(find.bySemanticsLabel(label))
        .getSemanticsData()
        .flagsCollection
        .isSelected ==
    Tristate.isTrue;

RecordingVibrationEngine _vibration(WidgetTester t) =>
    appContainer(t).read(vibrationEngineProvider) as RecordingVibrationEngine;

void main() {
  testWidgets('default state matches the board', (t) async {
    final h = t.ensureSemantics();
    await _open(t);

    expect(find.text('কম্পন পাঠান'), findsOneWidget);
    expect(
      find.text('ফোন কাঁপবে, আওয়াজ ছাড়াই মনে করিয়ে দিন।'),
      findsOneWidget,
    );
    expect(find.text('কাকে?'), findsOneWidget);
    expect(find.text('কী বলবেন?'), findsOneWidget);
    expect(find.text('কত জোরে?'), findsOneWidget);

    // Me (আব্বু) is not a recipient; আম্মু is selected first.
    expect(find.text('✓ আম্মু'), findsOneWidget);
    expect(find.text('দাদি'), findsOneWidget);
    expect(find.text('তানভীর'), findsOneWidget);
    expect(find.text('আব্বু'), findsNothing);

    for (final p in [
      'খেতে আসুন',
      'ফোন করুন',
      'বাড়ি আসুন',
      'খরচ লিখুন',
      'ওষুধ খান',
      'শুধু ডাকছি',
      'বাজেট শেষ',
    ]) {
      expect(find.text(p), findsOneWidget);
    }
    expect(_selected(t, 'খেতে আসুন'), isTrue);
    expect(_selected(t, 'ফোন করুন'), isFalse);
    expect(_selected(t, 'মাঝারি ··'), isTrue);
    expect(_selected(t, 'আস্তে ·'), isFalse);
    expect(_selected(t, 'জোরে ···'), isFalse);

    expect(find.text('আম্মুকে কম্পন পাঠান'), findsOneWidget);
    expect(
      find.text('আম্মুর ফোনে "খেতে আসুন" লেখা দেখাবে এবং ফোন কাঁপবে।'),
      findsOneWidget,
    );
    h.dispose();
  });

  testWidgets('multi-select shows the count; the last one cannot be removed',
      (t) async {
    await _open(t);
    await t.tap(find.text('দাদি'));
    await t.pump();
    expect(find.text('২ জনকে কম্পন পাঠান'), findsOneWidget);
    expect(
      find.text('সবার ফোনে "খেতে আসুন" লেখা দেখাবে এবং ফোন কাঁপবে।'),
      findsOneWidget,
    );

    await t.tap(find.text('তানভীর'));
    await t.pump();
    expect(find.text('৩ জনকে কম্পন পাঠান'), findsOneWidget);

    await t.tap(find.text('✓ আম্মু'));
    await t.tap(find.text('✓ দাদি'));
    await t.pump();
    expect(find.text('তানভীরকে কম্পন পাঠান'), findsOneWidget);
    expect(
      find.text('তানভীরের ফোনে "খেতে আসুন" লেখা দেখাবে এবং ফোন কাঁপবে।'),
      findsOneWidget,
    );

    await t.tap(find.text('✓ তানভীর'));
    await t.pump();
    expect(find.text('তানভীরকে কম্পন পাঠান'), findsOneWidget);
  });

  testWidgets('tapping a segment plays its exact vibration pattern', (t) async {
    final h = t.ensureSemantics();
    await _open(t);
    await t.tap(find.text('আস্তে ·'));
    await t.pump();
    await t.tap(find.text('জোরে ···'));
    await t.pump();
    await t.tap(find.text('মাঝারি ··'));
    await t.pump();
    expect(_vibration(t).patterns, [
      [0, 200],
      [0, 500, 200, 500, 200, 500],
      [0, 300, 150, 300],
    ]);
    expect(_selected(t, 'মাঝারি ··'), isTrue);
    h.dispose();
  });

  testWidgets('send calls the repository once and pops', (t) async {
    final repo = await _open(t);
    await t.tap(find.text('ফোন করুন'));
    await t.tap(find.text('জোরে ···'));
    await t.pump();
    await t.tap(find.text('আম্মুকে কম্পন পাঠান'));
    await t.pump();
    await t.pumpAndSettle();

    expect(repo.sends, hasLength(1));
    expect(repo.sends.single.recipientIds, ['u-ammu']);
    expect(repo.sends.single.phraseId, 'call_me');
    expect(repo.sends.single.intensity, Intensity.strong);
    expect(find.byType(BuzzScreen), findsNothing);
    expect(find.text('পাঠানো হয়েছে'), findsOneWidget);
  });

  testWidgets('429 shows the plain message and stays', (t) async {
    await _open(
      t,
      repo: FakeNudgeRepository(failWith: const NudgeRateLimited()),
    );
    await t.tap(find.text('আম্মুকে কম্পন পাঠান'));
    await t.pumpAndSettle();
    expect(find.text('একটু পরে আবার চেষ্টা করুন।'), findsOneWidget);
    expect(find.byType(BuzzScreen), findsOneWidget);
  });

  testWidgets('quiet hours of a chosen recipient are shown before sending',
      (t) async {
    await _open(
      t,
      presence: FakePresenceRepository({
        'u-dadi':
            const Presence(userId: 'u-dadi', online: false, quietNow: true),
      }),
    );
    expect(find.textContaining('চুপ সময়, পরে দেখবেন'), findsNothing);
    await t.tap(find.text('দাদি'));
    await t.pump();
    expect(find.text('দাদি: চুপ সময়, পরে দেখবেন'), findsOneWidget);
  });

  testWidgets('a budget alert link preselects the person and "বাজেট শেষ"',
      (t) async {
    final h = t.ensureSemantics();
    await _open(
      t,
      args: BuzzArgs.fromQuery(const {'to': 'u-tanvir', 'phrase': 'বাজেট শেষ'}),
    );
    expect(find.text('✓ তানভীর'), findsOneWidget);
    expect(find.text('আম্মু'), findsOneWidget);
    expect(_selected(t, 'বাজেট শেষ'), isTrue);
    expect(find.text('তানভীরকে কম্পন পাঠান'), findsOneWidget);
    h.dispose();
  });

  testWidgets('Simple mode speaks a tapped phrase; normal mode does not',
      (t) async {
    await _open(t, scale: UiScale.simple);
    await t.tap(find.text('ওষুধ খান'));
    await t.pump();
    final voice =
        appContainer(t).read(voiceServiceProvider) as FakeVoiceService;
    expect(voice.spoken, ['ওষুধ খান']);
  });

  testWidgets('normal mode stays silent on a phrase tap', (t) async {
    await _open(t);
    await t.tap(find.text('ওষুধ খান'));
    await t.pump();
    final voice =
        appContainer(t).read(voiceServiceProvider) as FakeVoiceService;
    expect(voice.spoken, isEmpty);
  });

  test('possessive names', () {
    const bn = Locale('bn');
    expect(possessiveName('আম্মু', bn), 'আম্মুর');
    expect(possessiveName('তানভীর', bn), 'তানভীরের');
    expect(possessiveName('দাদি', bn), 'দাদির');
    expect(possessiveName('Rina', const Locale('en')), "Rina's");
  });

  test('phrase ids resolve from ids, aliases and texts', () {
    const phrases = [
      Phrase(id: 'come_eat', textBn: 'খেতে আসুন', textEn: 'Come and eat'),
      Phrase(id: 'budget_over', textBn: 'বাজেট শেষ', textEn: 'Budget is over'),
    ];
    expect(resolvePhraseId('budget', phrases), 'budget_over');
    expect(resolvePhraseId('বাজেট শেষ', phrases), 'budget_over');
    expect(resolvePhraseId('Come and eat', phrases), 'come_eat');
    expect(resolvePhraseId('nope', phrases), isNull);
  });
}
