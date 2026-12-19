import 'dart:io';

import 'package:amar_poribar/core/audio/recorder_service.dart';
import 'package:amar_poribar/core/audio/voice_player.dart';
import 'package:amar_poribar/core/permissions/permission_gate.dart';
import 'package:amar_poribar/features/chat/data/fake_chat_repository.dart';
import 'package:amar_poribar/features/chat/data/voice_consent.dart';
import 'package:amar_poribar/features/chat/state/chat_providers.dart';
import 'package:amar_poribar/features/chat/ui/voice_note_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/fake_chat_media.dart';
import '../../helpers/pump_app.dart';

const _group = FakeChatRepository.groupId;

class _AllowGate extends PermissionGate {
  @override
  Future<PermissionResult> ensure(
    PermissionKind kind,
    BuildContext context,
  ) async =>
      PermissionResult.granted;
}

class _Rig {
  _Rig({int bytes = 20000, bool accepted = true})
      : recorder = FakeRecorderService(bytes: bytes),
        consent = FakeVoiceConsent(isAccepted: accepted),
        repo = FakeChatRepository(),
        dir = Directory.systemTemp.createTempSync('voice-test');

  final FakeRecorderService recorder;
  final FakeVoiceConsent consent;
  final FakeChatRepository repo;
  final Directory dir;

  File get file => File('${dir.path}/note.m4a');

  List<Override> get overrides => [
        recorderServiceProvider.overrideWithValue(recorder),
        voiceConsentProvider.overrideWithValue(consent),
        chatRepositoryProvider.overrideWithValue(repo),
        permissionGateProvider.overrideWithValue(_AllowGate()),
        voiceTempPathProvider.overrideWithValue(() async => file.path),
        voicePlayerProvider.overrideWith((ref) {
          final p = FakeChatVoicePlayer();
          ref.onDispose(p.dispose);
          return p;
        }),
      ];

  Future<void> pump(WidgetTester t) async {
    addTearDown(() => dir.deleteSync(recursive: true));
    await pumpApp(
      t,
      const VoiceNoteScreen(conversationId: _group),
      overrides: overrides,
    );
    await t.pump();
    await t.pump();
  }
}

void main() {
  testWidgets('shows the notice first and records only after "বুঝেছি"',
      (t) async {
    final rig = _Rig(accepted: false);
    await rig.pump(t);

    expect(
      find.text('ভয়েস মেসেজ আমাদের সার্ভারে থাকবে, ১৮০ দিন পর মুছে যাবে।'),
      findsOneWidget,
    );
    expect(rig.recorder.calls, isEmpty);

    await t.tap(find.text('বুঝেছি'));
    await t.pump();
    await t.pump();
    expect(rig.consent.posted, ['bn']);
    expect(rig.recorder.calls, ['start']);
    expect(find.text('রেকর্ড হচ্ছে'), findsOneWidget);
    expect(find.text('ফোনের কাছে মুখ রেখে বলুন'), findsOneWidget);
    expect(find.text('থামুন, শুনুন'), findsOneWidget);
    expect(find.text('বাদ'), findsOneWidget);
    expect(find.text('ভয়েস পাঠান'), findsOneWidget);
    expect(find.text('সবাইকে পাঠানো হবে · সর্বোচ্চ ১ মিনিট'), findsOneWidget);
    await t.tap(find.byKey(const ValueKey('voice-discard')));
    await t.pump();
  });

  testWidgets('accepted before: records at once, no notice', (t) async {
    final rig = _Rig();
    await rig.pump(t);
    expect(find.byKey(const ValueKey('voice-consent')), findsNothing);
    expect(rig.recorder.calls, ['start']);
    await t.tap(find.byKey(const ValueKey('voice-discard')));
    await t.pump();
  });

  testWidgets('the timer counts and the amplitude drives the bars', (t) async {
    final rig = _Rig();
    await rig.pump(t);
    expect(t.getSize(find.byKey(const ValueKey('voice-bar-0'))).height, 6);

    rig.recorder.emit(1);
    await t.pump(const Duration(milliseconds: 100));
    var h = t.getSize(find.byKey(const ValueKey('voice-bar-0'))).height;
    expect(h, 64); // loudest: the whole 64 dp box

    await t.pump(const Duration(seconds: 5));
    expect(find.text('০:০৫'), findsOneWidget);
    // The loud first slot closed; the quiet ones that follow are short.
    expect(t.getSize(find.byKey(const ValueKey('voice-bar-0'))).height, 64);
    h = t.getSize(find.byKey(const ValueKey('voice-bar-1'))).height;
    expect(h, 6);
    rig.recorder.emit(0.5);
    await t.pump(const Duration(milliseconds: 100));
    final live = t.getSize(find.byKey(const ValueKey('voice-bar-6'))).height;
    expect(live, closeTo(35, 0.5));
    await t.tap(find.byKey(const ValueKey('voice-discard')));
    await t.pump();
  });

  testWidgets('stops by itself at 60 s and offers review', (t) async {
    final rig = _Rig();
    await rig.pump(t);

    await t.pump(const Duration(seconds: 59));
    expect(rig.recorder.calls, ['start']);
    await t.pump(const Duration(seconds: 1));
    await t.pump();
    expect(rig.recorder.calls, ['start', 'stop']);
    expect(find.text('১:০০'), findsOneWidget);
    expect(find.byKey(const ValueKey('voice-send')), findsOneWidget);
    expect(find.text('আবার রেকর্ড'), findsOneWidget);
    expect(find.text('পাঠান'), findsOneWidget);
    expect(find.byKey(const ValueKey('voice-play')), findsOneWidget);
    expect(rig.file.existsSync(), isTrue);
    await t.tap(find.byKey(const ValueKey('voice-discard')));
    await t.pump();
  });

  testWidgets('a file over 600 KB is refused here, nothing is sent', (t) async {
    final rig = _Rig(bytes: 600001);
    await rig.pump(t);
    await t.pump(const Duration(seconds: 5));
    await t.tap(find.byKey(const ValueKey('voice-stop')));
    await t.pump();
    await t.pump();

    expect(find.text('ভয়েস অনেক বড় হয়ে গেছে'), findsOneWidget);
    expect(find.byKey(const ValueKey('voice-send')), findsNothing);
    expect(rig.repo.calls.where((c) => c.startsWith('sendVoice')), isEmpty);
    expect(rig.file.existsSync(), isFalse);
  });

  testWidgets('a note longer than 60 s is refused here too', (t) async {
    final rig = _Rig();
    rig.recorder.reportedDurationMs = 62000;
    await rig.pump(t);
    await t.tap(find.byKey(const ValueKey('voice-stop')));
    await t.pump();
    await t.pump();
    expect(find.text('ভয়েস অনেক বড় হয়ে গেছে'), findsOneWidget);
    expect(rig.repo.calls, isEmpty);
  });

  testWidgets('discard after listening deletes the file', (t) async {
    final rig = _Rig();
    await rig.pump(t);
    await t.pump(const Duration(seconds: 3));
    await t.tap(find.byKey(const ValueKey('voice-stop')));
    await t.pump();
    await t.pump();
    expect(rig.file.existsSync(), isTrue);

    await t.tap(find.byKey(const ValueKey('voice-discard')));
    await t.pump();
    expect(rig.file.existsSync(), isFalse);
    expect(rig.repo.calls, isEmpty);
  });

  testWidgets('"আবার রেকর্ড" starts over and "পাঠান" queues the note',
      (t) async {
    final rig = _Rig();
    await rig.pump(t);
    await t.pump(const Duration(seconds: 3));
    await t.tap(find.byKey(const ValueKey('voice-stop')));
    await t.pump();
    await t.pump();

    await t.tap(find.byKey(const ValueKey('voice-again')));
    await t.pump();
    await t.pump();
    expect(rig.recorder.calls, ['start', 'stop', 'start']);
    expect(find.text('০:০০'), findsOneWidget);

    await t.pump(const Duration(seconds: 4));
    await t.tap(find.byKey(const ValueKey('voice-stop')));
    await t.pump();
    await t.pump();
    await t.tap(find.byKey(const ValueKey('voice-send')));
    await t.pump();
    await t.pump();
    expect(rig.repo.calls, ['sendVoice $_group']);
    // The outbox owns the file now: the screen leaves it for the worker to delete.
    expect(rig.file.existsSync(), isTrue);
  });
}
