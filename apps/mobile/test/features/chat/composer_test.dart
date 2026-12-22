import 'dart:async';

import 'package:amar_poribar/data/realtime/frames.dart';
import 'package:amar_poribar/features/buzz/ui/buzz_screen.dart';
import 'package:amar_poribar/features/chat/data/fake_chat_repository.dart';
import 'package:amar_poribar/features/chat/state/chat_providers.dart';
import 'package:amar_poribar/features/chat/ui/chat_screen.dart';
import 'package:amar_poribar/features/chat/ui/composer.dart';
import 'package:amar_poribar/features/presence/data/presence_repository.dart';
import 'package:amar_poribar/features/presence/state/presence_provider.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import '../../helpers/fakes.dart';
import '../../helpers/pump_app.dart';

const _group = FakeChatRepository.groupId;

DateTime _start() => DateTime.utc(2026, 11, 9, 12, 10);

class _Harness {
  _Harness(this.repo, this.clock);
  final FakeChatRepository repo;
  final FakeClock clock;
  final List<String> typingSent = [];
  final typing = StreamController<TypingEvent>.broadcast(sync: true);
  late GoRouter router;
}

Future<_Harness> _pump(
  WidgetTester t, {
  String conversationId = _group,
  List<ChatMessage>? messages,
  List<Override> overrides = const [],
}) async {
  final clock = FakeClock(_start());
  final h = _Harness(
    FakeChatRepository(clock: clock.now, messages: messages),
    clock,
  );
  addTearDown(h.typing.close);
  h.router = GoRouter(
    initialLocation: '/talk/$conversationId',
    routes: [
      GoRoute(
        path: '/talk/:conversationId',
        builder: (_, s) =>
            ChatScreen(conversationId: s.pathParameters['conversationId']!),
      ),
      GoRoute(
        path: '/voice-note/:conversationId',
        builder: (_, s) =>
            Text('voice note ${s.pathParameters['conversationId']}'),
      ),
      GoRoute(
        path: '/talk/:conversationId/video',
        builder: (_, s) =>
            Text('video message ${s.pathParameters['conversationId']}'),
      ),
      GoRoute(
        path: '/buzz',
        builder: (_, s) => Text(
          'buzz ${(s.extra as BuzzArgs?)?.recipientIds?.join(',') ?? 'all'}',
        ),
      ),
    ],
  );
  addTearDown(h.router.dispose);
  await pumpApp(
    t,
    const SizedBox(),
    router: h.router,
    size: const Size(390, 1400),
    overrides: [
      chatRepositoryProvider.overrideWithValue(h.repo),
      chatClockProvider.overrideWithValue(clock.now),
      chatTypingSenderProvider.overrideWithValue(h.typingSent.add),
      chatTypingEventsProvider.overrideWithValue(h.typing.stream),
      ...overrides,
    ],
  );
  await t.pumpAndSettle();
  return h;
}

final _field = find.byKey(const ValueKey('composer-field'));
final _send = find.byKey(const ValueKey('composer-send'));
final _mic = find.byKey(const ValueKey('composer-mic'));

void main() {
  testWidgets('board: buzz, "এখানে লিখুন…" and the 64 dp mic button',
      (t) async {
    final semantics = t.ensureSemantics();
    await _pump(t);
    expect(find.text('এখানে লিখুন…'), findsOneWidget);
    expect(find.bySemanticsLabel('কম্পন'), findsOneWidget);
    expect(find.bySemanticsLabel('ভয়েস রেকর্ড'), findsOneWidget);
    expect(t.getSize(_mic), const Size(64, 64));
    expect(
      t.getSize(find.byKey(const ValueKey('composer-buzz'))),
      const Size(56, 56),
    );
    expect(t.getSize(_field).height, greaterThanOrEqualTo(56));
    expect(_send, findsNothing);
    semantics.dispose();
  });

  testWidgets('mic opens the voice note route', (t) async {
    await _pump(t);
    await t.tap(_mic);
    await t.pumpAndSettle();
    expect(find.text('voice note $_group'), findsOneWidget);
  });

  testWidgets('long-press on the mic offers "ভিডিও পাঠান" (T-MOB-67)',
      (t) async {
    await _pump(t);
    await t.longPress(_mic);
    await t.pumpAndSettle();
    expect(find.text('ভিডিও পাঠান'), findsOneWidget);
    await t.tap(find.byKey(const ValueKey('composer-menu-video')));
    await t.pumpAndSettle();
    expect(find.text('video message $_group'), findsOneWidget);
  });

  testWidgets('buzz opens /buzz, with the other person in a direct chat',
      (t) async {
    await _pump(t, conversationId: 'c-ammu');
    await t.tap(find.byKey(const ValueKey('composer-buzz')));
    await t.pumpAndSettle();
    expect(find.text('buzz u-ammu'), findsOneWidget);
  });

  testWidgets('typing a message and sending it queues it and clears the field',
      (t) async {
    final h = await _pump(t);
    await t.enterText(_field, '  আসছি  ');
    await t.pump();
    expect(_mic, findsNothing);
    await t.tap(_send);
    await t.pumpAndSettle();
    expect(h.repo.calls, contains('sendText $_group'));
    final mine = h.repo.messages.last;
    expect(mine.body, 'আসছি');
    expect(mine.receipt, ChatReceipt.sending);
    expect(find.text('আসছি'), findsOneWidget);
    expect(find.text('সন্ধ্যা ৬:১০ · পাঠানো হচ্ছে'), findsOneWidget);
    expect(t.widget<TextField>(_field).controller!.text, isEmpty);
    expect(_mic, findsOneWidget);
  });

  testWidgets('more than 2,000 characters cannot be sent', (t) async {
    final h = await _pump(t);
    await t.enterText(_field, 'ক' * 1700);
    await t.pump();
    expect(find.byKey(const ValueKey('composer-counter')), findsNothing);

    await t.enterText(_field, 'ক' * 2000);
    await t.pump();
    expect(find.text('২০০০/২০০০'), findsOneWidget);
    expect(find.text('২০০০ অক্ষরের বেশি লেখা যাবে না'), findsNothing);

    await t.enterText(_field, 'ক' * 2001);
    await t.pump();
    expect(find.text('২০০১/২০০০'), findsOneWidget);
    expect(find.text('২০০০ অক্ষরের বেশি লেখা যাবে না'), findsOneWidget);
    await t.tap(_send);
    await t.pumpAndSettle();
    expect(h.repo.calls.where((c) => c.startsWith('sendText')), isEmpty);

    // Back to 2,000: it goes.
    await t.enterText(_field, 'ক' * 2000);
    await t.pump();
    await t.tap(_send);
    await t.pumpAndSettle();
    expect(h.repo.calls, contains('sendText $_group'));
  });

  testWidgets('typing is sent at most every 3 s while composing', (t) async {
    final h = await _pump(t);
    await t.enterText(_field, 'আ');
    await t.enterText(_field, 'আস');
    h.clock.advance(const Duration(seconds: 2));
    await t.enterText(_field, 'আসছ');
    expect(h.typingSent, [_group]);
    h.clock.advance(const Duration(seconds: 1));
    await t.enterText(_field, 'আসছি');
    expect(h.typingSent, [_group, _group]);
    // Clearing the field sends nothing.
    h.clock.advance(const Duration(seconds: 5));
    await t.enterText(_field, '');
    expect(h.typingSent, hasLength(2));
  });

  group('typing line', () {
    TypingEvent ev(String user, {String conv = _group}) =>
        TypingEvent(conversationId: conv, userId: user);

    testWidgets('"{name} লিখছেন…" for 4 s after a typing event', (t) async {
      final h = await _pump(t);
      h.typing.add(ev('u-ammu'));
      await t.pump();
      expect(find.text('আম্মু লিখছেন…'), findsOneWidget);
      await t.pump(const Duration(seconds: 3));
      expect(find.text('আম্মু লিখছেন…'), findsOneWidget);
      await t.pump(const Duration(seconds: 1));
      expect(find.text('আম্মু লিখছেন…'), findsNothing);
    });

    testWidgets('not for me, another conversation, or a hidden member',
        (t) async {
      final h = await _pump(
        t,
        overrides: [
          presenceRepositoryProvider.overrideWithValue(
            FakePresenceRepository(const {
              'u-dadi': Presence(userId: 'u-dadi', online: false),
            }),
          ),
        ],
      );
      h.typing
        ..add(ev('u-abbu'))
        ..add(ev('u-ammu', conv: 'c-ammu'))
        ..add(ev('u-dadi'));
      await t.pump();
      expect(find.textContaining('লিখছেন…'), findsNothing);
      await t.pump(const Duration(seconds: 5));
    });
  });

  testWidgets('a failed message shows "আবার পাঠান" and retries', (t) async {
    final h = await _pump(
      t,
      messages: [
        ...FakeChatRepository.seedMessages,
        const ChatMessage(
          id: 'client-9',
          clientId: 'client-9',
          conversationId: _group,
          senderId: 'u-abbu',
          kind: 'text',
          body: 'যায়নি',
          createdAt: '2026-11-09T12:08:00.000Z',
          receipt: ChatReceipt.failed,
        ),
      ],
    );
    expect(find.text('সন্ধ্যা ৬:০৮ · পাঠানো যায়নি'), findsOneWidget);
    await t.tap(find.text('আবার পাঠান'));
    await t.pumpAndSettle();
    expect(h.repo.calls, contains('retry client-9'));
    expect(find.text('আবার পাঠান'), findsNothing);
    expect(find.text('সন্ধ্যা ৬:০৮ · পাঠানো হচ্ছে'), findsOneWidget);
  });

  test('Composer is the chat screen composer', () {
    expect(const Composer(conversationId: 'c').conversationId, 'c');
  });
}
