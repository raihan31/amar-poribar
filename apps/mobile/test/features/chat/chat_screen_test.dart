import 'dart:io';

import 'package:amar_poribar/core/audio/voice_player.dart';
import 'package:amar_poribar/core/theme/ui_scale.dart';
import 'package:amar_poribar/features/chat/data/fake_chat_repository.dart';
import 'package:amar_poribar/features/chat/state/chat_providers.dart';
import 'package:amar_poribar/features/chat/state/media_cache_provider.dart';
import 'package:amar_poribar/features/chat/ui/chat_format.dart';
import 'package:amar_poribar/features/chat/ui/chat_screen.dart';
import 'package:amar_poribar/features/chat/widgets/day_chip.dart';
import 'package:amar_poribar/presentation/providers/auth_provider.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import '../../helpers/fake_chat_media.dart';
import '../../helpers/fake_voice_service.dart';
import '../../helpers/fakes.dart';
import '../../helpers/pump_app.dart';

const _group = FakeChatRepository.groupId;

/// 12:10 UTC = 18:10 in Dhaka, a few minutes after the seeded thread.
DateTime _start() => DateTime.utc(2026, 11, 9, 12, 10);

const _yesterdayText = ChatMessage(
  id: 'm0',
  conversationId: _group,
  senderId: 'u-ammu',
  kind: 'text',
  body: 'কাল দেখা হবে',
  createdAt: '2026-11-08T10:00:00.000Z',
);

const _callDone = ChatMessage(
  id: 'm7',
  conversationId: _group,
  senderId: '',
  kind: 'call',
  meta: {
    'card': 'call',
    'outcome': 'completed',
    'from': 'u-tanvir',
    'durationSec': 323,
  },
  createdAt: '2026-11-09T12:06:00.000Z',
);

const _callMissed = ChatMessage(
  id: 'm8',
  conversationId: _group,
  senderId: '',
  kind: 'call',
  meta: {'card': 'call', 'outcome': 'missed', 'from': 'u-ammu'},
  createdAt: '2026-11-09T12:07:00.000Z',
);

ChatMessage _mine(ChatReceipt r, {String createdAt = '2026-11-09T12:08:00Z'}) =>
    ChatMessage(
      id: 'mine-${r.name}',
      conversationId: _group,
      senderId: 'u-abbu',
      kind: 'text',
      body: 'আমি আসছি',
      createdAt: createdAt,
      receipt: r,
    );

FakeChatRepository _repo(FakeClock clock, {List<ChatMessage>? messages}) =>
    FakeChatRepository(clock: clock.now, messages: messages);

Future<FakeVoiceService> _pump(
  WidgetTester t,
  FakeChatRepository repo,
  FakeClock clock, {
  List<Override> overrides = const [],
  Size size = const Size(390, 2400),
}) async {
  await pumpApp(
    t,
    const ChatScreen(conversationId: _group),
    size: size,
    overrides: [
      chatRepositoryProvider.overrideWithValue(repo),
      chatClockProvider.overrideWithValue(clock.now),
      mediaCacheProvider.overrideWithValue(
        FakeChatMediaCache(file: File('cached-chat-media.m4a')),
      ),
      voicePlayerProvider.overrideWith((ref) {
        final player = FakeChatVoicePlayer();
        ref.onDispose(player.dispose);
        return player;
      }),
      ...overrides,
    ],
  );
  await t.pumpAndSettle();
  return appContainer(t).read(voiceServiceProvider) as FakeVoiceService;
}

void main() {
  testWidgets('renders every bubble kind with the board strings', (t) async {
    final semantics = t.ensureSemantics();

    final clock = FakeClock(_start());
    await _pump(
      t,
      _repo(
        clock,
        messages: [
          ...FakeChatRepository.seedMessages,
          _yesterdayText,
          _callDone,
          _callMissed,
        ],
      ),
      clock,
    );

    // Header.
    expect(find.text('সবাই'), findsOneWidget);
    expect(find.text('আব্বু, আম্মু, দাদি, তানভীর'), findsOneWidget);
    expect(find.bySemanticsLabel('পেছনে'), findsOneWidget);
    expect(find.bySemanticsLabel('ভিডিও কল'), findsOneWidget);

    // Bubbles and cards.
    expect(find.text('আজ বাজারে ইলিশ উঠেছে, নেব?'), findsOneWidget);
    expect(find.text('আম্মু'), findsWidgets); // sender name in the bubble
    expect(find.text('সন্ধ্যা ৬:০২'), findsOneWidget);
    expect(find.text('হ্যাঁ, দুই কেজি নিন'), findsOneWidget);
    expect(find.text('দাদির ভয়েস · ০:১৮'), findsOneWidget);
    expect(find.text('তানভীরের ভিডিও · ০:২৪'), findsOneWidget);
    expect(
      find.text('আব্বু আম্মুকে কম্পন দিয়েছেন: খেতে আসুন'),
      findsOneWidget,
    );
    expect(find.text('আম্মু খরচ লিখেছেন: বাজার ৳ ৮৫০'), findsOneWidget);
    expect(find.text('তানভীর ভিডিও কল করেছিলেন · ৫:২৩'), findsOneWidget);
    expect(find.text('মিস্ড কল'), findsOneWidget);
    expect(find.bySemanticsLabel('শুনুন'), findsOneWidget); // voice play

    // Day chips: one per day, above that day's messages.
    expect(find.widgetWithText(DayChip, 'আজ'), findsOneWidget);
    expect(find.widgetWithText(DayChip, 'গতকাল'), findsOneWidget);
    final today = t.getTopLeft(find.widgetWithText(DayChip, 'আজ')).dy;
    final yesterday = t.getTopLeft(find.widgetWithText(DayChip, 'গতকাল')).dy;
    final old = t.getTopLeft(find.text('কাল দেখা হবে')).dy;
    final buzz =
        t.getTopLeft(find.text('আব্বু আম্মুকে কম্পন দিয়েছেন: খেতে আসুন')).dy;
    expect(yesterday, lessThan(old));
    expect(old, lessThan(today));
    expect(today, lessThan(buzz));
    semantics.dispose();
  });

  testWidgets('my last message shows its receipt in words', (t) async {
    final clock = FakeClock(_start());
    await _pump(t, _repo(clock), clock);
    // Seeded m6 is mine and delivered.
    expect(find.text('সন্ধ্যা ৬:০৫ · পৌঁছেছে ✓✓'), findsOneWidget);
    // Someone else's message: time only.
    expect(find.text('সন্ধ্যা ৬:০২'), findsOneWidget);
  });

  for (final (r, words) in [
    (ChatReceipt.sending, 'পাঠানো হচ্ছে'),
    (ChatReceipt.sent, 'পাঠানো হয়েছে ✓'),
    (ChatReceipt.delivered, 'পৌঁছেছে ✓✓'),
    (ChatReceipt.read, 'পড়েছে ✓✓'),
  ]) {
    testWidgets('receipt ${r.name} reads "$words"', (t) async {
      final clock = FakeClock(_start());
      await _pump(
        t,
        _repo(clock, messages: [...FakeChatRepository.seedMessages, _mine(r)]),
        clock,
      );
      expect(find.text('সন্ধ্যা ৬:০৮ · $words'), findsOneWidget);
      // Only on my last message: the older m6 shows its time alone.
      expect(find.text('সন্ধ্যা ৬:০৫'), findsOneWidget);
    });
  }

  testWidgets('long-press sheet: শুনুন speaks the message text (FR-CHAT-08)',
      (t) async {
    final clock = FakeClock(_start());
    final voice = await _pump(t, _repo(clock), clock);
    await t.longPress(find.text('আজ বাজারে ইলিশ উঠেছে, নেব?'));
    await t.pumpAndSettle();
    expect(find.widgetWithText(OutlinedButton, 'শুনুন'), findsOneWidget);
    // Someone else's message cannot be deleted.
    expect(find.text('সবার কাছ থেকে মুছুন'), findsNothing);
    await t.tap(find.widgetWithText(OutlinedButton, 'শুনুন'));
    await t.pumpAndSettle();
    expect(voice.spoken, ['আজ বাজারে ইলিশ উঠেছে, নেব?']);
  });

  testWidgets('my message can be deleted within 24 h', (t) async {
    final clock = FakeClock(_start());
    final repo = _repo(clock);
    await _pump(t, repo, clock);
    await t.longPress(find.text('হ্যাঁ, দুই কেজি নিন'));
    await t.pumpAndSettle();
    await t.tap(find.text('সবার কাছ থেকে মুছুন'));
    await t.pumpAndSettle();
    expect(repo.calls, contains('delete m6'));
    expect(find.text('হ্যাঁ, দুই কেজি নিন'), findsNothing);
    expect(find.text('মুছে ফেলা হয়েছে'), findsOneWidget);
  });

  testWidgets('after 24 h the delete action is not offered', (t) async {
    final clock = FakeClock(_start());
    final repo = _repo(clock);
    await _pump(t, repo, clock);
    clock.advance(const Duration(hours: 24, minutes: 1));
    await t.longPress(find.text('হ্যাঁ, দুই কেজি নিন'));
    await t.pumpAndSettle();
    expect(find.widgetWithText(OutlinedButton, 'শুনুন'), findsOneWidget);
    expect(find.text('সবার কাছ থেকে মুছুন'), findsNothing);
    expect(repo.calls.where((c) => c.startsWith('delete')), isEmpty);
  });

  testWidgets('marks read on open and on each new message; open conversation',
      (t) async {
    final clock = FakeClock(_start());
    final repo = _repo(clock);
    await _pump(t, repo, clock);
    expect(repo.openConversation, _group);
    expect(repo.calls, contains('markRead $_group m6'));

    repo.receive(
      const ChatMessage(
        id: 'm9',
        conversationId: _group,
        senderId: 'u-dadi',
        kind: 'text',
        body: 'আমি রান্না করছি',
        createdAt: '2026-11-09T12:09:00.000Z',
      ),
    );
    await t.pumpAndSettle();
    expect(find.text('আমি রান্না করছি'), findsOneWidget);
    expect(repo.calls, contains('markRead $_group m9'));

    await t.pumpWidget(const SizedBox());
    expect(repo.openConversation, isNull);
  });

  group('auto read-aloud of new incoming text (FR-CHAT-08)', () {
    const incoming = ChatMessage(
      id: 'm9',
      conversationId: _group,
      senderId: 'u-ammu',
      kind: 'text',
      body: 'খেতে আসুন',
      createdAt: '2026-11-09T12:09:00.000Z',
    );

    testWidgets('speaks it in Simple mode', (t) async {
      final clock = FakeClock(_start());
      final repo = _repo(clock);
      final voice = await _pump(
        t,
        repo,
        clock,
        overrides: [uiScaleProvider.overrideWith((ref) => UiScale.simple)],
      );
      // Messages already there on open are not read.
      expect(voice.spoken, isEmpty);
      repo.receive(incoming);
      await t.pumpAndSettle();
      expect(voice.spoken, ['খেতে আসুন']);
      // My own new message is not read.
      await repo.sendText(_group, 'আসছি');
      await t.pumpAndSettle();
      expect(voice.spoken, ['খেতে আসুন']);
    });

    testWidgets('stays quiet in normal mode', (t) async {
      final clock = FakeClock(_start());
      final repo = _repo(clock);
      final voice = await _pump(t, repo, clock);
      repo.receive(incoming);
      await t.pumpAndSettle();
      expect(voice.spoken, isEmpty);
    });
  });

  testWidgets('scrolling to the top loads older messages', (t) async {
    final clock = FakeClock(_start());
    final many = [
      for (var i = 0; i < 40; i++)
        ChatMessage(
          id: 'x$i',
          conversationId: _group,
          senderId: i.isEven ? 'u-ammu' : 'u-abbu',
          kind: 'text',
          body: 'বার্তা $i',
          createdAt: DateTime.utc(2026, 11, 9, 10, i).toIso8601String(),
        ),
    ];
    final repo = _repo(clock, messages: many);
    await _pump(t, repo, clock, size: const Size(390, 844));
    expect(repo.calls.where((c) => c.startsWith('loadOlder')), isEmpty);
    await t.fling(find.byType(ListView), const Offset(0, 3000), 3000);
    await t.pumpAndSettle();
    expect(repo.calls, contains('loadOlder $_group'));
  });

  group('expense card', () {
    Future<GoRouter> pumpRouted(
      WidgetTester t,
      List<ChatMessage> messages,
    ) async {
      final clock = FakeClock(_start());
      final router = GoRouter(
        initialLocation: '/talk/$_group',
        routes: [
          GoRoute(
            path: '/talk/:conversationId',
            builder: (_, s) => ChatScreen(
              conversationId: s.pathParameters['conversationId']!,
            ),
          ),
          GoRoute(
            path: '/txn/:id',
            builder: (_, s) => Text('txn ${s.pathParameters['id']}'),
          ),
        ],
      );
      addTearDown(router.dispose);
      await pumpApp(
        t,
        const SizedBox(),
        router: router,
        overrides: [
          chatRepositoryProvider
              .overrideWithValue(_repo(clock, messages: messages)),
          chatClockProvider.overrideWithValue(clock.now),
        ],
      );
      await t.pumpAndSettle();
      return router;
    }

    ChatMessage expense(String id, Map<String, dynamic> extra) => ChatMessage(
          id: id,
          conversationId: _group,
          senderId: '',
          kind: 'expense',
          meta: {
            'card': 'expense',
            'by': 'u-ammu',
            'category': 'বাজার',
            'amountPaisa': 85000,
            ...extra,
          },
          createdAt: '2026-11-09T11:45:00.000Z',
        );

    testWidgets('tapping opens /txn/:id', (t) async {
      await pumpRouted(t, [
        expense('e1', {'txnId': 't-42'}),
      ]);
      await t.tap(find.text('আম্মু খরচ লিখেছেন: বাজার ৳ ৮৫০'));
      await t.pumpAndSettle();
      expect(find.text('txn t-42'), findsOneWidget);
    });

    testWidgets('a private-hidden one does not open', (t) async {
      await pumpRouted(t, [
        expense('e1', {'txnId': 't-42', 'private': true}),
      ]);
      await t.tap(find.text('আম্মু খরচ লিখেছেন: বাজার ৳ ৮৫০'));
      await t.pumpAndSettle();
      expect(find.text('txn t-42'), findsNothing);
    });
  });

  test('possessive and duration helpers', () {
    expect(possessive('দাদি', 'bn'), 'দাদির');
    expect(possessive('তানভীর', 'bn'), 'তানভীরের');
    expect(possessive('আম্মু', 'bn'), 'আম্মুর');
    expect(possessive('Dadi', 'en'), "Dadi's");
  });

  testWidgets('buzz card tells the sender it was seen (FR-NUDGE-04)',
      (t) async {
    final clock = FakeClock(_start());
    await _pump(
      t,
      _repo(
        clock,
        messages: const [
          ChatMessage(
            id: 'n1',
            conversationId: _group,
            senderId: '',
            kind: 'nudge',
            meta: {
              'card': 'nudge',
              'from': 'u-abbu',
              'to': 'u-ammu',
              'phrase': 'খেতে আসুন',
              'status': 'seen',
            },
            createdAt: '2026-11-09T11:40:00.000Z',
          ),
        ],
      ),
      clock,
    );
    expect(
      find.text('আব্বু আম্মুকে কম্পন দিয়েছেন: খেতে আসুন · দেখেছে'),
      findsOneWidget,
    );
  });
}
