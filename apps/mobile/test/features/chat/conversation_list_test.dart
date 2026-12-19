import 'package:amar_poribar/core/money/money_format.dart';
import 'package:amar_poribar/features/chat/data/fake_chat_repository.dart';
import 'package:amar_poribar/features/chat/state/chat_providers.dart';
import 'package:amar_poribar/features/chat/ui/chat_format.dart';
import 'package:amar_poribar/features/chat/ui/chat_screen.dart';
import 'package:amar_poribar/features/chat/ui/conversation_list_screen.dart';
import 'package:amar_poribar/features/chat/widgets/conversation_row.dart';
import 'package:amar_poribar/l10n/gen/app_localizations.dart';
import 'package:amar_poribar/ui/bottom_tabs.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import '../../helpers/pump_app.dart';

/// 12:10 UTC = 18:10 in Dhaka on Monday 9 November 2026, a few minutes after the seeded thread.
DateTime _now() => DateTime.utc(2026, 11, 9, 12, 10);

const _expense = ConversationSummary(
  id: 'c-nana',
  familyId: 'f-rahim',
  kind: 'direct',
  title: 'নানা',
  otherUserId: 'u-nana',
  lastKind: 'expense',
  lastPreview: 'বিদ্যুৎ বিল ৳ ২,৩৪০',
  lastAt: '2026-11-03T05:00:00.000Z',
);

const _call = ConversationSummary(
  id: 'c-call',
  familyId: 'f-rahim',
  kind: 'direct',
  title: 'মামা',
  otherUserId: 'u-mama',
  lastKind: 'call',
  lastAt: '2026-10-20T05:00:00.000Z',
);

/// The list in a tab frame whose badge reads `totalUnreadProvider`, as `AppShell` does.
class _Tabbed extends ConsumerWidget {
  const _Tabbed();

  @override
  Widget build(BuildContext context, WidgetRef ref) => Scaffold(
        body: const ConversationListScreen(),
        bottomNavigationBar: AppBottomTabs(
          index: 1,
          onSelect: (_) {},
          chatBadge: ref.watch(totalUnreadProvider),
        ),
      );
}

Future<void> _pump(
  WidgetTester t, {
  FakeChatRepository? repo,
  List<Override> overrides = const [],
  Widget screen = const ConversationListScreen(),
  Size size = const Size(390, 844),
}) async {
  await pumpApp(
    t,
    screen,
    size: size,
    overrides: [
      chatRepositoryProvider.overrideWithValue(repo ?? FakeChatRepository()),
      chatClockProvider.overrideWithValue(_now),
      ...overrides,
    ],
  );
  await t.pumpAndSettle();
}

Finder _row(String id) => find.byKey(ValueKey('conversation-$id'));

Future<GoRouter> _pumpRouted(WidgetTester t, FakeChatRepository repo) async {
  final router = GoRouter(
    initialLocation: '/talk',
    routes: [
      GoRoute(
        path: '/talk',
        builder: (_, __) => const ConversationListScreen(),
        routes: [
          GoRoute(
            path: ':conversationId',
            builder: (_, s) =>
                Text('chat ${s.pathParameters['conversationId']}'),
          ),
        ],
      ),
      GoRoute(path: '/buzz', builder: (_, __) => const Text('BUZZ')),
      GoRoute(
        path: '/call/:callId',
        builder: (_, s) => Text('call ${s.pathParameters['callId']}'),
      ),
    ],
  );
  addTearDown(router.dispose);
  await pumpApp(
    t,
    const SizedBox(),
    router: router,
    overrides: [
      chatRepositoryProvider.overrideWithValue(repo),
      chatClockProvider.overrideWithValue(_now),
    ],
  );
  await t.pumpAndSettle();
  return router;
}

void main() {
  testWidgets('header: title and the two big buttons', (t) async {
    await _pump(t);
    expect(find.text('কথা'), findsOneWidget);
    expect(find.byKey(const Key('chat-list-buzz')), findsOneWidget);
    expect(find.byKey(const Key('chat-list-video')), findsOneWidget);
    expect(t.getSize(find.byKey(const Key('chat-list-buzz'))).height, 64);
    expect(find.text('কম্পন'), findsOneWidget);
    expect(find.text('ভিডিও'), findsWidgets);
  });

  testWidgets('rows are sorted by lastAt, newest first', (t) async {
    final unsorted = [
      FakeChatRepository.seedConversations[2], // দাদি, yesterday
      _call, // October
      FakeChatRepository.seedConversations[0], // সবাই, 18:05
      _expense, // last Tuesday
      FakeChatRepository.seedConversations[3], // তানভীর, yesterday earlier
      FakeChatRepository.seedConversations[1], // আম্মু, 17:55
    ];
    await _pump(
      t,
      size: const Size(390, 1400),
      overrides: [
        conversationsProvider.overrideWith((ref) => Stream.value(unsorted)),
      ],
    );
    final ids = [
      'c-all',
      'c-ammu',
      'c-dadi',
      'c-tanvir',
      _expense.id,
      _call.id,
    ];
    final tops = [for (final id in ids) t.getTopLeft(_row(id)).dy];
    expect(tops, orderedEquals([...tops]..sort()));
  });

  testWidgets('unread badge "২", bold title; read rows have neither', (
    t,
  ) async {
    await _pump(t);
    final group = _row('c-all');
    expect(
      find.descendant(of: group, matching: find.text('২')),
      findsOneWidget,
    );
    expect(find.byKey(const ValueKey('unread-c-all')), findsOneWidget);
    expect(find.byKey(const ValueKey('unread-c-ammu')), findsNothing);
    final title = t.widget<Text>(
      find.descendant(of: group, matching: find.text('সবাই')),
    );
    expect(title.style!.fontWeight, FontWeight.w700);
    expect(title.style!.fontSize, 18);
    final read = t.widget<Text>(
      find.descendant(of: _row('c-ammu'), matching: find.text('আম্মু')),
    );
    expect(read.style!.fontWeight, isNot(FontWeight.w700));
  });

  testWidgets('preview icons and words by kind', (t) async {
    final repo = FakeChatRepository(
      conversations: [...FakeChatRepository.seedConversations, _expense, _call],
    );
    await _pump(t, repo: repo, size: const Size(390, 1400));

    IconData icon(String id) =>
        t.widget<Icon>(find.byKey(ValueKey('preview-icon-$id'))).icon!;
    expect(icon('c-all'), Icons.chat_bubble_outline);
    expect(icon('c-ammu'), Icons.mic_none);
    expect(icon('c-dadi'), Icons.vibration);
    expect(icon('c-tanvir'), Icons.videocam_outlined);
    expect(icon(_expense.id), Icons.receipt_long_outlined);
    expect(icon(_call.id), Icons.call_outlined);
    for (final id in [
      'c-all',
      'c-ammu',
      'c-dadi',
      'c-tanvir',
      _expense.id,
      _call.id,
    ]) {
      expect(t.getSize(find.byKey(ValueKey('preview-icon-$id'))).width, 20);
    }

    Finder text(String id, String s) =>
        find.descendant(of: _row(id), matching: find.text(s));
    expect(text('c-all', 'ইলিশ নেবেন?'), findsOneWidget);
    expect(text('c-ammu', 'ভয়েস মেসেজ'), findsOneWidget);
    expect(text('c-dadi', 'কম্পন: খেতে আসুন'), findsOneWidget);
    expect(text('c-tanvir', 'ভিডিও'), findsOneWidget);
    expect(text(_expense.id, 'খরচ: বিদ্যুৎ বিল ৳ ২,৩৪০'), findsOneWidget);
    expect(text(_call.id, 'ভিডিও কল'), findsOneWidget);
  });

  testWidgets('time in words', (t) async {
    final repo = FakeChatRepository(
      conversations: [...FakeChatRepository.seedConversations, _expense, _call],
    );
    await _pump(t, repo: repo, size: const Size(390, 1400));
    Finder text(String id, String s) =>
        find.descendant(of: _row(id), matching: find.text(s));
    expect(text('c-all', '৫ মিনিট আগে'), findsOneWidget);
    expect(text('c-ammu', '১৫ মিনিট আগে'), findsOneWidget);
    expect(text('c-dadi', 'গতকাল'), findsOneWidget);
    expect(text(_expense.id, 'মঙ্গলবার'), findsOneWidget);
    expect(text(_call.id, '২০ অক্টোবর'), findsOneWidget);
  });

  test('conversationTime: just now, today as a clock time', () {
    final l10n = lookupAppLocalizations(const Locale('bn'));
    String at(String? iso) =>
        conversationTime(l10n, iso, _now(), NumeralStyle.bangla);
    expect(at('2026-11-09T12:09:40Z'), 'এইমাত্র');
    expect(
      at('2026-11-09T05:00:00Z'),
      chatTime(l10n, '2026-11-09T05:00:00Z', NumeralStyle.bangla),
    );
    expect(at('2026-11-08T12:00:00Z'), 'গতকাল');
    expect(at(null), '');
  });

  testWidgets('direct rows show presence as dot and word; the group does not', (
    t,
  ) async {
    await _pump(t);
    // FakeFamilyRepository: আম্মু online, দাদি and তানভীর offline.
    expect(
      find.descendant(of: _row('c-ammu'), matching: find.text('অনলাইন')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: _row('c-dadi'), matching: find.text('অফলাইন')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: _row('c-all'), matching: find.text('অনলাইন')),
      findsNothing,
    );
    expect(
      find.descendant(of: _row('c-all'), matching: find.text('অফলাইন')),
      findsNothing,
    );
  });

  testWidgets('the tab badge and the list agree', (t) async {
    final repo = FakeChatRepository();
    await _pump(t, repo: repo, screen: const _Tabbed());
    // The row badge and the tab badge both read ২.
    expect(find.text('২'), findsNWidgets(2));
    expect(
      find.descendant(of: find.byType(AppBottomTabs), matching: find.text('২')),
      findsOneWidget,
    );

    await repo.markRead(FakeChatRepository.groupId, 'm6');
    await t.pumpAndSettle();
    expect(find.text('২'), findsNothing);

    repo.receive(
      const ChatMessage(
        id: 'm9',
        conversationId: 'c-dadi',
        senderId: 'u-dadi',
        kind: 'voice',
        durationMs: 12000,
        createdAt: '2026-11-09T12:09:00.000Z',
      ),
    );
    await t.pumpAndSettle();
    expect(find.text('১'), findsNWidgets(2));
    // The new message moved দাদি to the top.
    expect(
      t.getTopLeft(_row('c-dadi')).dy,
      lessThan(t.getTopLeft(_row('c-all')).dy),
    );
  });

  testWidgets('tapping a row opens /talk/:conversationId', (t) async {
    await _pumpRouted(t, FakeChatRepository());
    await t.tap(find.text('আম্মু'));
    await t.pumpAndSettle();
    expect(find.text('chat c-ammu'), findsOneWidget);
  });

  testWidgets('কম্পন opens /buzz, ভিডিও opens the call picker', (t) async {
    final router = await _pumpRouted(t, FakeChatRepository());
    await t.tap(find.byKey(const Key('chat-list-buzz')));
    await t.pumpAndSettle();
    expect(find.text('BUZZ'), findsOneWidget);
    router.pop();
    await t.pumpAndSettle();
    await t.tap(find.byKey(const Key('chat-list-video')));
    await t.pumpAndSettle();
    expect(find.text('call new'), findsOneWidget);
  });

  testWidgets('empty state: words and a কম্পন দিন button to /buzz', (t) async {
    await _pumpRouted(t, FakeChatRepository(conversations: const []));
    expect(find.text('এখনও কোনো কথা হয়নি'), findsOneWidget);
    expect(find.text('কম্পন দিন'), findsOneWidget);
    await t.tap(find.text('কম্পন দিন'));
    await t.pumpAndSettle();
    expect(find.text('BUZZ'), findsOneWidget);
  });

  test('previewText keeps plain text and deleted words as they are', () {
    final l10n = lookupAppLocalizations(const Locale('bn'));
    const deleted = ConversationSummary(
      id: 'x',
      familyId: 'f',
      kind: 'group',
      title: 'সবাই',
      lastPreview: chatDeletedPreview,
    );
    expect(previewText(l10n, deleted), 'মুছে ফেলা হয়েছে');
    expect(chatDigits('12', NumeralStyle.bangla), '১২');
  });

  test('server media summaries use one localized label', () {
    final bn = lookupAppLocalizations(const Locale('bn'));
    final en = lookupAppLocalizations(const Locale('en'));
    const voice = ConversationSummary(
      id: 'voice',
      familyId: 'f',
      kind: 'group',
      title: 'সবাই',
      lastKind: 'voice',
      lastPreview: 'ভয়েস মেসেজ',
    );
    const video = ConversationSummary(
      id: 'video',
      familyId: 'f',
      kind: 'group',
      title: 'সবাই',
      lastKind: 'video',
      lastPreview: 'ভিডিও মেসেজ',
    );
    const deleted = ConversationSummary(
      id: 'deleted',
      familyId: 'f',
      kind: 'group',
      title: 'সবাই',
      lastKind: 'voice',
      lastPreview: chatDeletedPreview,
    );
    expect(previewText(bn, voice), 'ভয়েস মেসেজ');
    expect(previewText(bn, video), 'ভিডিও');
    expect(previewText(en, voice), 'Voice message');
    expect(previewText(en, video), 'Video');
    expect(previewText(en, deleted), 'This message was deleted');
  });
}
