import 'package:amar_poribar/core/rtc/signaling.dart';
import 'package:amar_poribar/data/realtime/frames.dart';
import 'package:amar_poribar/features/buzz/state/buzz_providers.dart';
import 'package:amar_poribar/features/buzz/state/incoming_providers.dart';
import 'package:amar_poribar/features/buzz/ui/incoming_buzz_screen.dart';
import 'package:amar_poribar/features/call/data/call_repository.dart';
import 'package:amar_poribar/features/call/state/call_providers.dart';
import 'package:amar_poribar/features/chat/data/fake_chat_repository.dart';
import 'package:amar_poribar/features/chat/state/chat_providers.dart';
import 'package:amar_poribar/features/chat/ui/chat_screen.dart';
import 'package:amar_poribar/features/home/data/home_repository.dart';
import 'package:amar_poribar/features/home/state/home_providers.dart';
import 'package:amar_poribar/features/home/ui/home_screen.dart';
import 'package:amar_poribar/features/notifications/data/inbox_repository.dart';
import 'package:amar_poribar/features/notifications/state/inbox_providers.dart';
import 'package:amar_poribar/features/notifications/ui/notifications_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import '../../helpers/call_ui_fakes.dart';
import '../../helpers/pump_app.dart';

GoRouter _router(Widget home, {String initial = '/'}) => GoRouter(
      initialLocation: initial,
      routes: [
        GoRoute(path: '/', builder: (_, __) => home),
        GoRoute(
          path: '/call/:callId',
          builder: (_, s) => Text('CALL ${s.pathParameters['callId']}'),
        ),
        GoRoute(path: '/talk', builder: (_, __) => const Text('TALK')),
      ],
    );

Future<void> _settle(WidgetTester t) async {
  await t.pump();
  await t.pump(const Duration(milliseconds: 50));
  await t.pump(const Duration(milliseconds: 50));
}

Future<void> _unmount(WidgetTester t) async {
  await t.pumpWidget(const SizedBox());
  await t.pump(const Duration(milliseconds: 10));
}

void main() {
  testWidgets('chat header video in a 1:1 starts one call with that person',
      (t) async {
    final calls = FakeCallEntryRepository();
    await pumpApp(
      t,
      const SizedBox(),
      router: _router(const ChatScreen(conversationId: 'c-tanvir')),
      overrides: [
        chatRepositoryProvider.overrideWithValue(FakeChatRepository()),
        callRepositoryProvider.overrideWithValue(calls),
      ],
    );
    await t.pumpAndSettle();
    await t.tap(find.bySemanticsLabel('ভিডিও কল').first);
    await _settle(t);
    expect(calls.started, ['u-tanvir']);
    expect(find.text('CALL call-1'), findsOneWidget);
  });

  testWidgets('chat header video in the group opens the picker, then calls',
      (t) async {
    final calls = FakeCallEntryRepository();
    await pumpApp(
      t,
      const SizedBox(),
      router: _router(
        const ChatScreen(conversationId: FakeChatRepository.groupId),
      ),
      overrides: [
        chatRepositoryProvider.overrideWithValue(FakeChatRepository()),
        callRepositoryProvider.overrideWithValue(calls),
      ],
    );
    await t.pumpAndSettle();
    await t.tap(find.bySemanticsLabel('ভিডিও কল').first);
    await t.pumpAndSettle();
    expect(find.text('কাকে ভিডিও কল করবেন?'), findsOneWidget);
    expect(calls.started, isEmpty);
    await t.tap(find.byKey(const Key('call-pick-u-dadi')));
    await _settle(t);
    expect(calls.started, ['u-dadi']);
    expect(find.text('CALL call-1'), findsOneWidget);
  });

  testWidgets('Home tile "ভিডিও" picks a member and starts one call',
      (t) async {
    final calls = FakeCallEntryRepository();
    await pumpApp(
      t,
      const SizedBox(),
      router: _router(const HomeScreen()),
      overrides: [
        homeRepositoryProvider.overrideWithValue(FakeHomeRepository()),
        homeClockProvider.overrideWithValue(
          () => DateTime.utc(2026, 11, 9, 12),
        ),
        callRepositoryProvider.overrideWithValue(calls),
      ],
    );
    await _settle(t);
    await t.tap(find.text('ভিডিও'));
    await t.pumpAndSettle();
    await t.tap(find.byKey(const Key('call-pick-u-ammu')));
    await _settle(t);
    expect(calls.started, ['u-ammu']);
    expect(find.text('CALL call-1'), findsOneWidget);
    await _unmount(t);
  });

  testWidgets('Home member sheet "ভিডিও" calls that member directly',
      (t) async {
    final calls = FakeCallEntryRepository();
    await pumpApp(
      t,
      const SizedBox(),
      router: _router(const HomeScreen()),
      overrides: [
        homeRepositoryProvider.overrideWithValue(FakeHomeRepository()),
        homeClockProvider.overrideWithValue(
          () => DateTime.utc(2026, 11, 9, 12),
        ),
        callRepositoryProvider.overrideWithValue(calls),
      ],
    );
    await _settle(t);
    await t.tap(find.text('দাদি'));
    await t.pumpAndSettle();
    await t.tap(find.text('ভিডিও').last);
    await _settle(t);
    expect(calls.started, ['u-dadi']);
    await _unmount(t);
  });

  testWidgets('buzz reply "ফোন করি" starts a call with the sender', (t) async {
    final calls = FakeCallEntryRepository();
    final nudges = FakeNudgeRepository()
      ..received['n1'] = const IncomingNudge(
        nudgeId: 'n1',
        fromUserId: 'u-abbu',
        phraseText: 'খেতে আসুন',
      );
    await pumpApp(
      t,
      const SizedBox(),
      router: _router(const IncomingBuzzScreen(nudgeId: 'n1')),
      overrides: [
        nudgeRepositoryProvider.overrideWithValue(nudges),
        callRepositoryProvider.overrideWithValue(calls),
        dialerProvider.overrideWithValue((n) async {}),
      ],
    );
    await _settle(t);
    await t.tap(find.byKey(const Key('incoming-call')));
    await t.pumpAndSettle(const Duration(milliseconds: 100));
    expect(calls.started, ['u-abbu']);
    expect(find.text('CALL call-1'), findsOneWidget);
  });

  testWidgets('a missed-call inbox item has "ফোন করুন" that calls back',
      (t) async {
    final calls = FakeCallEntryRepository();
    final inbox = FakeInboxRepository(
      clock: () => DateTime.utc(2026, 11, 9, 12),
      items: const [
        InboxItem(
          id: 'i1',
          kind: 'call',
          title: 'মিস্ড কল',
          body: 'তানভীর ফোন করেছিলেন',
          data: {'outcome': 'missed', 'from': 'u-tanvir', 'callId': 'x'},
          createdAt: '2026-11-09T11:00:00Z',
        ),
      ],
    );
    await pumpApp(
      t,
      const SizedBox(),
      router: _router(const NotificationsScreen()),
      overrides: [
        inboxRepositoryProvider.overrideWithValue(inbox),
        homeClockProvider.overrideWithValue(
          () => DateTime.utc(2026, 11, 9, 12),
        ),
        listenAllPauseProvider.overrideWithValue(Duration.zero),
        notificationPreferencesProvider.overrideWith((ref) async => null),
        callRepositoryProvider.overrideWithValue(calls),
      ],
    );
    await _settle(t);
    expect(find.text('ফোন করুন'), findsOneWidget);
    await t.tap(find.text('ফোন করুন'));
    await _settle(t);
    expect(calls.started, ['u-tanvir']);
    expect(find.text('CALL call-1'), findsOneWidget);
  });

  testWidgets('while busy no call starts and the user is told', (t) async {
    final calls = FakeCallEntryRepository(busy: true);
    await pumpApp(
      t,
      const SizedBox(),
      router: _router(const ChatScreen(conversationId: 'c-tanvir')),
      overrides: [
        chatRepositoryProvider.overrideWithValue(FakeChatRepository()),
        callRepositoryProvider.overrideWithValue(calls),
      ],
    );
    await t.pumpAndSettle();
    await t.tap(find.bySemanticsLabel('ভিডিও কল').first);
    await _settle(t);
    expect(calls.started, isEmpty);
    expect(find.text('আপনি আরেকটি কলে আছেন'), findsOneWidget);
    expect(find.textContaining('CALL'), findsNothing);
  });

  group('SessionCallEntryRepository', () {
    test('a second start while a call is active is busy', () async {
      final c = ProviderContainer(
        overrides: [
          callSessionProvider.overrideWith(
            (ref) => StubSession(
              const CallSessionState(
                phase: CallPhase.connected,
                callId: 'c1',
              ),
            ),
          ),
        ],
      );
      addTearDown(c.dispose);
      expect(
        SessionCallEntryRepository(c.read(_refProvider)).start('u-ammu'),
        throwsA(isA<CallBusyException>()),
      );
    });

    test('a second invite while in a call is rejected, not rung', () async {
      final rig = SessionRig();
      addTearDown(() => rig.events.close());
      final c = ProviderContainer(
        overrides: [
          signalingProvider.overrideWithValue(rig.signaling),
          callSessionProvider.overrideWith(
            (ref) => StubSession(
              const CallSessionState(
                phase: CallPhase.connected,
                callId: 'c1',
              ),
            ),
          ),
        ],
      );
      addTearDown(c.dispose);
      final id = await SessionCallEntryRepository(c.read(_refProvider))
          .handleInvite(const CallInvite('c2', from: 'u-ammu', video: true));
      await Future<void>.delayed(Duration.zero);
      expect(id, isNull);
      final frame = rig.sent.single as ClientFrame;
      expect(frame.type, 'call.reject');
      expect(c.read(callSessionProvider)!.state.callId, 'c1');
    });
  });
}

final _refProvider = Provider<Ref>((ref) => ref);
