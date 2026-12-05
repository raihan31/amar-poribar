import 'dart:async';

import 'package:amar_poribar/core/l10n/relative_time.dart';
import 'package:amar_poribar/core/theme/tokens.dart';
import 'package:amar_poribar/data/realtime/realtime_client.dart';
import 'package:amar_poribar/domain/models/member.dart';
import 'package:amar_poribar/domain/models/role.dart';
import 'package:amar_poribar/features/family/data/fake_family_repository.dart';
import 'package:amar_poribar/features/presence/data/presence_repository.dart';
import 'package:amar_poribar/features/presence/state/presence_provider.dart';
import 'package:amar_poribar/features/settings/state/preferences_controller.dart';
import 'package:amar_poribar/ui/member_avatar.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/fake_realtime_server.dart';
import '../../helpers/pump_app.dart';

const _bn = Locale('bn');

/// One frame at 60 Hz: the dot must change by the next frame after the event.
const _frame = Duration(milliseconds: 16);

/// 2026-11-09 16:00 in Dhaka (10:00 UTC).
final _now = DateTime.utc(2026, 11, 9, 10);

/// A Dhaka wall-clock time as a UTC instant.
DateTime _dhaka(int y, int mo, int d, int h, [int mi = 0]) =>
    DateTime.utc(y, mo, d, h, mi).subtract(const Duration(hours: 6));

RealtimeClient _client(FakeRealtimeServer server) => RealtimeClient(
      connector: server.connect,
      accessToken: () async => 'tok',
      refreshToken: (_) async => null,
      deviceId: () async => 'dev-1',
      familyId: 'fam-1',
    );

const _ammu = Member(
  userId: 'u-ammu',
  name: 'আম্মু',
  role: FamilyRole.admin,
  avatarIndex: 1,
);

/// The colour of the presence dot (the inner circle of the ring).
Color? _dotColor(WidgetTester t) {
  final boxes = t
      .widgetList<Container>(
        find.descendant(
          of: find.byType(MemberAvatar),
          matching: find.byType(Container),
        ),
      )
      .map((c) => c.decoration)
      .whereType<BoxDecoration>()
      .where((d) => d.color == AppTokens.green || d.color == AppTokens.muted);
  return boxes.isEmpty ? null : boxes.single.color;
}

void main() {
  group('lastSeenWords (Asia/Dhaka, words only)', () {
    final cases = <String, (DateTime, String)>{
      'two minutes ago': (
        _now.subtract(const Duration(minutes: 2)),
        'এইমাত্র',
      ),
      'this morning': (_dhaka(2026, 11, 9, 8, 30), 'আজ সকালে'),
      'just after midnight is still today': (
        _dhaka(2026, 11, 9, 0, 10),
        'আজ সকালে',
      ),
      'noon': (_dhaka(2026, 11, 9, 13), 'আজ দুপুরে'),
      'afternoon': (_dhaka(2026, 11, 9, 15, 30), 'আজ বিকেলে'),
      'yesterday evening': (_dhaka(2026, 11, 8, 21), 'গতকাল'),
      'yesterday just before midnight Dhaka (UTC same day)': (
        _dhaka(2026, 11, 8, 23, 59),
        'গতকাল',
      ),
      'three days': (_dhaka(2026, 11, 6, 12), '৩ দিন আগে'),
      'six days': (_dhaka(2026, 11, 3, 12), '৬ দিন আগে'),
      'two weeks': (_dhaka(2026, 10, 24, 12), '২ সপ্তাহ আগে'),
      'long ago': (_dhaka(2026, 8, 1, 12), 'অনেক দিন আগে'),
    };
    cases.forEach((name, c) {
      test(
        '$name → ${c.$2}',
        () => expect(lastSeenWords(c.$1, _bn, now: _now), c.$2),
      );
    });

    test('evening and night of the same day', () {
      final late = DateTime.utc(2026, 11, 9, 17); // 23:00 Dhaka
      final evening = lastSeenWords(_dhaka(2026, 11, 9, 19), _bn, now: late);
      expect(evening, 'আজ সন্ধ্যায়');
      expect(lastSeenWords(_dhaka(2026, 11, 9, 21), _bn, now: late), 'আজ রাতে');
    });

    test('never an exact time: no clock digits in any answer', () {
      for (var h = 0; h < 24 * 40; h += 5) {
        final words =
            lastSeenWords(_now.subtract(Duration(hours: h)), _bn, now: _now);
        expect(words, isNot(contains(':')));
        expect(words, isNot(matches(RegExp('[০-৯]{1,2}[:.][০-৯]'))));
      }
    });
  });

  group('RealtimePresenceRepository', () {
    late FakeRealtimeServer server;
    late RealtimeClient client;
    late List<List<Presence>> fetched;
    late int fetchCalls;

    setUp(() async {
      server = FakeRealtimeServer();
      client = _client(server);
      fetched = [];
      fetchCalls = 0;
    });
    tearDown(() => client.dispose());

    RealtimePresenceRepository make() {
      final repo = RealtimePresenceRepository(
        client: client,
        fetch: () async {
          fetchCalls++;
          return fetched.isEmpty ? const [] : fetched.removeAt(0);
        },
      );
      addTearDown(repo.dispose);
      return repo;
    }

    test('initial state from the list; events update it', () async {
      final repo = make();
      fetched.add(const [
        Presence(userId: 'u-ammu', online: true),
        Presence(userId: 'u-dadi', online: false, lastSeenBucket: 'yesterday'),
      ]);
      await repo.refresh();
      expect(repo.current['u-ammu']!.online, isTrue);
      expect(repo.current['u-dadi']!.lastSeenWords(_bn), 'গতকাল');

      await client.connect();
      await pumpEventQueue();
      server.serverSend({'t': 'presence', 'userId': 'u-dadi', 'online': true});
      await pumpEventQueue();
      expect(repo.current['u-dadi']!.online, isTrue);
      expect(repo.current['u-dadi']!.lastSeenWords(_bn), isNull);
    });

    test('each connect reloads the list (catch-up)', () async {
      make();
      await client.connect();
      await pumpEventQueue();
      expect(fetchCalls, 1);
      server.dropAll();
      await pumpEventQueue(); // the client notices and waits to retry
      await client.reconnectNow();
      await pumpEventQueue();
      expect(fetchCalls, 2);
    });

    test('an older list never overwrites a newer event', () async {
      final gate = Completer<List<Presence>>();
      final repo = RealtimePresenceRepository(
        client: client,
        fetch: () => gate.future,
      );
      addTearDown(repo.dispose);
      await client.connect(); // starts the catch-up fetch
      await pumpEventQueue();
      server.serverSend({'t': 'presence', 'userId': 'u-ammu', 'online': true});
      await pumpEventQueue();
      gate.complete(const [Presence(userId: 'u-ammu', online: false)]);
      await pumpEventQueue();
      expect(repo.current['u-ammu']!.online, isTrue);
    });

    test(
        'setHidden sends presence.hide {hidden}; offline it waits for the '
        'next connect', () async {
      final repo = make();
      await repo.setHidden(true);
      expect(server.framesOfType('presence.hide'), isEmpty);

      await client.connect();
      await pumpEventQueue();
      expect(
        server.framesOfType('presence.hide').map((f) => f['hidden']),
        [true],
      );

      await repo.setHidden(false);
      await pumpEventQueue();
      expect(
        server.framesOfType('presence.hide').map((f) => f['hidden']),
        [true, false],
      );
    });
  });

  group('hidden users', () {
    test('hidden = online:false without lastSeen: no last seen words', () {
      final p = Presence.fromJson({'userId': 'u', 'online': false})!;
      expect(p.lastSeenWords(_bn, now: _now), isNull);
      expect(presenceLabel(p, _bn, now: _now), 'অফলাইন');
    });

    test('server bucket "earlier" (also used for hidden users) shows nothing',
        () {
      final p = Presence.fromJson(
        {'userId': 'u', 'online': false, 'lastSeenBucket': 'earlier'},
      )!;
      expect(presenceLabel(p, _bn, now: _now), 'অফলাইন');
    });

    test('online never carries a last seen', () {
      final p = Presence.fromJson({
        'userId': 'u',
        'online': true,
        'lastSeen': '2026-11-09T02:00:00Z',
      })!;
      expect(p.lastSeen, isNull);
      expect(presenceLabel(p, _bn, place: 'রিয়াদ'), 'রিয়াদ · অনলাইন');
    });

    test('offline with lastSeen shows words, with the place first', () {
      final p = Presence.fromJson({
        'userId': 'u',
        'online': false,
        'lastSeen': _dhaka(2026, 11, 8, 20).toIso8601String(),
      })!;
      expect(
        presenceLabel(p, _bn, place: 'রিয়াদ', now: _now),
        'রিয়াদ · অফলাইন · গতকাল',
      );
    });

    testWidgets('a hidden user in the list shows offline and no last seen',
        (t) async {
      final repo = FakePresenceRepository({
        'u-ammu': const Presence(userId: 'u-ammu', online: false),
      });
      await pumpApp(
        t,
        const Scaffold(
          body: MemberAvatar(m: _ammu, live: true, showLabel: true),
        ),
        overrides: [presenceRepositoryProvider.overrideWithValue(repo)],
      );
      await t.pump();
      expect(find.text('অফলাইন'), findsOneWidget);
      expect(_dotColor(t), AppTokens.muted);
    });
  });

  testWidgets('a presence event flips the dot within one frame', (t) async {
    final server = FakeRealtimeServer();
    final client = _client(server);
    final repo = RealtimePresenceRepository(client: client);
    addTearDown(() async {
      repo.dispose();
      await client.dispose();
    });

    await pumpApp(
      t,
      const Scaffold(
        body: MemberAvatar(m: _ammu, live: true, showLabel: true),
      ),
      overrides: [
        ...realtimeFakes(server),
        presenceRepositoryProvider.overrideWithValue(repo),
      ],
    );
    await client.connect();
    await t.pump();
    expect(find.text('অফলাইন'), findsOneWidget);
    expect(_dotColor(t), AppTokens.muted);

    server.serverSend({'t': 'presence', 'userId': 'u-ammu', 'online': true});
    await t.pump(_frame);
    expect(find.text('অনলাইন'), findsOneWidget);
    expect(_dotColor(t), AppTokens.green);
    expect(
      find.bySemanticsLabel('আম্মু, অনলাইন'),
      findsOneWidget,
    );

    server.serverSend({'t': 'presence', 'userId': 'u-ammu', 'online': false});
    await t.pump(_frame);
    expect(find.text('অফলাইন'), findsOneWidget);
    expect(_dotColor(t), AppTokens.muted);

    await client.disconnect(); // stop the heartbeat timer before the test ends
  });

  testWidgets('my own avatar follows my hide switch', (t) async {
    await pumpApp(
      t,
      const Scaffold(
        body: MemberAvatar(
          m: Member(
            userId: FakeFamilyRepository.meId,
            name: 'আব্বু',
            role: FamilyRole.owner,
          ),
          live: true,
          showLabel: true,
        ),
      ),
      overrides: [preferencesPushProvider.overrideWithValue((_) async => true)],
    );
    await t.pumpAndSettle();
    expect(find.text('অনলাইন'), findsOneWidget);

    final c = appContainer(t);
    final prefs = c.read(preferencesProvider.notifier);
    await prefs.loaded;
    await t.runAsync(() => prefs.setHidePresence(true));
    await t.pump();
    expect(find.text('অফলাইন'), findsOneWidget);
  });

  test('presence.hide is sent when the preference changes', () async {
    final repo = FakePresenceRepository();
    final hide = StateProvider<bool>((_) => false);
    final c = ProviderContainer(
      overrides: [
        presenceRepositoryProvider.overrideWithValue(repo),
        preferencesProvider.overrideWith(
          (ref) => _PrefsStub(ref, ref.watch(hide)),
        ),
      ],
    );
    addTearDown(c.dispose);
    c.read(presenceHideWiringProvider);
    c.read(hide.notifier).state = true;
    await pumpEventQueue();
    c.read(hide.notifier).state = false;
    await pumpEventQueue();
    expect(repo.hiddenCalls, [true, false]);
  });
}

/// Preferences with only `hidePresence` set; no store, no server.
class _PrefsStub extends PreferencesController {
  _PrefsStub(super.ref, bool hide) : super(autoLoad: false) {
    state = Preferences(hidePresence: hide);
  }
}
