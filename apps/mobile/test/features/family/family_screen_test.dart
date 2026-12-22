import 'package:amar_poribar/features/call/data/call_repository.dart';
import 'package:amar_poribar/features/chat/data/fake_chat_repository.dart';
import 'package:amar_poribar/features/chat/state/chat_providers.dart';
import 'package:amar_poribar/features/family/data/fake_family_repository.dart';
import 'package:amar_poribar/features/family/data/member_admin_repository.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';
import 'package:amar_poribar/features/family/state/family_tab_providers.dart';
import 'package:amar_poribar/features/family/ui/family_screen.dart';
import 'package:amar_poribar/features/family/ui/invite_sheet.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import '../../helpers/pump_app.dart';

GoRouter _router() => GoRouter(
      initialLocation: '/family',
      routes: [
        GoRoute(path: '/family', builder: (_, __) => const FamilyScreen()),
        GoRoute(path: '/plans', builder: (_, __) => const Text('PLANS')),
        GoRoute(path: '/settings', builder: (_, __) => const Text('SETTINGS')),
        GoRoute(path: '/buzz', builder: (_, s) => Text('BUZZ ${s.uri}')),
        GoRoute(
          path: '/talk/:conversationId',
          builder: (_, s) => Text('CHAT ${s.pathParameters['conversationId']}'),
        ),
        GoRoute(
          path: '/call/:callId',
          builder: (_, s) => Text('CALL ${s.uri}'),
        ),
      ],
    );

List<Override> _over({
  String me = FakeFamilyRepository.meId,
  FakeMemberAdminRepository? admin,
  FakeChatRepository? chat,
  List<String>? shared,
  FakeCallEntryRepository? calls,
}) =>
    [
      callRepositoryProvider
          .overrideWithValue(calls ?? FakeCallEntryRepository()),
      myUserIdProvider.overrideWith((ref) async => me),
      memberAdminRepositoryProvider
          .overrideWithValue(admin ?? FakeMemberAdminRepository()),
      if (chat != null) chatRepositoryProvider.overrideWithValue(chat),
      if (shared != null)
        shareTextProvider.overrideWithValue((text) async => shared.add(text)),
    ];

Future<void> _settle(WidgetTester t) async {
  for (var i = 0; i < 5; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
}

Future<void> _pump(WidgetTester t, List<Override> overrides) async {
  await pumpApp(t, const SizedBox(), router: _router(), overrides: overrides);
  await _settle(t);
}

void main() {
  testWidgets('rows and role words are exact (board Members.dc.html)',
      (t) async {
    await _pump(t, _over());
    expect(find.text('রহিম পরিবার'), findsOneWidget);
    expect(
      find.text('৫ জন সদস্য · কম্পন বা কথা পাঠাতে ছবিতে চাপ দিন'),
      findsOneWidget,
    );
    expect(find.text('আব্বু (আপনি)'), findsOneWidget);
    for (final name in ['আম্মু', 'দাদি', 'তানভীর']) {
      expect(find.text(name), findsOneWidget);
    }
    expect(find.text('মালিক'), findsOneWidget);
    expect(find.text('অ্যাডমিন'), findsOneWidget);
    expect(find.text('সদস্য'), findsOneWidget);
    expect(find.text('দর্শক · রিয়াদ'), findsOneWidget);
    expect(find.text('০১৭৯৮ ৭৬৫ ৪৩২'), findsOneWidget);
    expect(find.text('আমন্ত্রণ পাঠানো হয়েছে · ৬ দিন বাকি'), findsOneWidget);
    expect(find.text('+ নম্বর দিয়ে ডাকুন'), findsOneWidget);
    expect(find.text('লিংক পাঠান (৭ দিন চলবে)'), findsOneWidget);
    // FR-PRES-01: dot and word for every member.
    expect(find.text('অনলাইন'), findsNWidgets(2));
    expect(find.text('অফলাইন'), findsNWidgets(2));
    // My own row has no buttons; everyone else has buzz.
    expect(find.byKey(const ValueKey('fam-buzz-u-abbu')), findsNothing);
    expect(find.byKey(const ValueKey('fam-talk-u-abbu')), findsNothing);
    for (final id in ['u-ammu', 'u-dadi', 'u-tanvir']) {
      expect(find.byKey(ValueKey('fam-buzz-$id')), findsOneWidget);
    }
    expect(find.bySemanticsLabel('কম্পন'), findsNWidgets(3));
  });

  testWidgets('viewer row shows the video button instead of talk', (t) async {
    await _pump(t, _over());
    expect(find.byKey(const ValueKey('fam-video-u-tanvir')), findsOneWidget);
    expect(find.byKey(const ValueKey('fam-talk-u-tanvir')), findsNothing);
    expect(find.byKey(const ValueKey('fam-talk-u-ammu')), findsOneWidget);
    expect(find.byKey(const ValueKey('fam-video-u-ammu')), findsNothing);
    await t.tap(find.byKey(const ValueKey('fam-video-u-tanvir')));
    await _settle(t);
    expect(find.text('CALL /call/call-1'), findsOneWidget);
  });

  testWidgets('buzz opens the buzz screen for that member', (t) async {
    await _pump(t, _over());
    await t.tap(find.byKey(const ValueKey('fam-buzz-u-dadi')));
    await _settle(t);
    expect(find.text('BUZZ /buzz?to=u-dadi'), findsOneWidget);
  });

  testWidgets('talk opens the direct conversation', (t) async {
    final chat = FakeChatRepository();
    await _pump(t, _over(chat: chat));
    await t.tap(find.byKey(const ValueKey('fam-talk-u-ammu')));
    await _settle(t);
    expect(chat.calls, contains('openDirect u-ammu'));
    expect(find.text('CHAT c-ammu'), findsOneWidget);
  });

  testWidgets('the gear opens settings', (t) async {
    await _pump(t, _over());
    await t.tap(find.byKey(const ValueKey('fam-settings')));
    await _settle(t);
    expect(find.text('SETTINGS'), findsOneWidget);
  });

  testWidgets('an admin sees the role sheet for a member', (t) async {
    final admin = FakeMemberAdminRepository();
    await _pump(t, _over(me: 'u-ammu', admin: admin));
    expect(find.text('আম্মু (আপনি)'), findsOneWidget);
    // An admin cannot manage the owner.
    expect(find.byKey(const ValueKey('fam-manage-u-abbu')), findsNothing);
    await t.tap(find.byKey(const ValueKey('fam-manage-u-dadi')));
    await _settle(t);
    expect(find.text('দাদি-এর ভূমিকা'), findsOneWidget);
    // Only the owner makes admins (canAssignRole).
    expect(find.byKey(const ValueKey('fam-role-admin')), findsNothing);
    expect(find.byKey(const ValueKey('fam-role-viewer')), findsOneWidget);
    expect(find.text('মালিকানা দিন'), findsNothing);
    await t.tap(find.byKey(const ValueKey('fam-role-viewer')));
    await _settle(t);
    expect(admin.calls, ['changeRole u-dadi viewer']);
    expect(find.text('ভূমিকা বদলানো হয়েছে'), findsOneWidget);
  });

  testWidgets('a member sees no role sheet and no invite buttons', (t) async {
    await _pump(t, _over(me: 'u-dadi'));
    expect(find.text('দাদি (আপনি)'), findsOneWidget);
    for (final id in ['u-abbu', 'u-ammu', 'u-tanvir']) {
      expect(find.byKey(ValueKey('fam-manage-$id')), findsNothing);
    }
    await t.tap(find.text('তানভীর'));
    await _settle(t);
    expect(find.textContaining('ভূমিকা'), findsNothing);
    expect(find.text('+ নম্বর দিয়ে ডাকুন'), findsNothing);
    expect(find.text('লিংক পাঠান (৭ দিন চলবে)'), findsNothing);
    // Pending invites are for Owner/Admin only.
    expect(find.text('০১৭৯৮ ৭৬৫ ৪৩২'), findsNothing);
  });

  testWidgets('the owner removes a member after confirming', (t) async {
    final admin = FakeMemberAdminRepository();
    await _pump(t, _over(admin: admin));
    await t.tap(find.byKey(const ValueKey('fam-manage-u-dadi')));
    await _settle(t);
    // The owner may make admins.
    expect(find.byKey(const ValueKey('fam-role-admin')), findsOneWidget);
    await t.tap(find.text('পরিবার থেকে সরিয়ে দিন'));
    await _settle(t);
    expect(find.text('দাদিকে পরিবার থেকে সরিয়ে দেবেন?'), findsOneWidget);
    await t.tap(find.text('হ্যাঁ, সরিয়ে দিন'));
    await _settle(t);
    expect(admin.calls, ['remove u-dadi']);
  });

  testWidgets('the owner transfers ownership to an admin (FR-FAM-07)',
      (t) async {
    final admin = FakeMemberAdminRepository();
    await _pump(t, _over(admin: admin));
    await t.tap(find.byKey(const ValueKey('fam-manage-u-ammu')));
    await _settle(t);
    await t.tap(find.text('মালিকানা দিন'));
    await _settle(t);
    expect(
      find.text('নতুন মালিক সাথে সাথে সব ক্ষমতা পাবেন, আর আপনি অ্যাডমিন হবেন।'),
      findsOneWidget,
    );
    await t.tap(find.text('আম্মুকে মালিক করুন'));
    await _settle(t);
    expect(admin.calls, ['transferOwnership u-ammu']);
  });

  testWidgets('invite by phone sends the number and role', (t) async {
    final admin = FakeMemberAdminRepository();
    await _pump(t, _over(admin: admin));
    await t.tap(find.text('+ নম্বর দিয়ে ডাকুন'));
    await _settle(t);
    await t.enterText(
      find.byKey(const ValueKey('fam-invite-phone')),
      '০১৭১২ ৩৪৫ ৬৭৮',
    );
    await t.tap(find.text('আমন্ত্রণ পাঠান'));
    await _settle(t);
    expect(admin.calls, ['invitePhone 01712345678 member']);
    expect(find.text('আমন্ত্রণ পাঠানো হয়েছে'), findsOneWidget);
  });

  testWidgets('a wrong number is refused in the sheet', (t) async {
    final admin = FakeMemberAdminRepository();
    await _pump(t, _over(admin: admin));
    await t.tap(find.text('+ নম্বর দিয়ে ডাকুন'));
    await _settle(t);
    await t.enterText(find.byKey(const ValueKey('fam-invite-phone')), '12345');
    await t.tap(find.text('আমন্ত্রণ পাঠান'));
    await _settle(t);
    expect(find.text('০১ দিয়ে শুরু ১১ সংখ্যার নম্বর দিন'), findsOneWidget);
    expect(admin.calls, isEmpty);
  });

  testWidgets('inviting beyond the plan limit routes to plans', (t) async {
    final admin = FakeMemberAdminRepository(memberLimitReached: true);
    await _pump(t, _over(admin: admin));
    await t.tap(find.text('+ নম্বর দিয়ে ডাকুন'));
    await _settle(t);
    await t.enterText(
      find.byKey(const ValueKey('fam-invite-phone')),
      '01712345678',
    );
    await t.tap(find.text('আমন্ত্রণ পাঠান'));
    await _settle(t);
    expect(find.text('PLANS'), findsOneWidget);
  });

  testWidgets('a link beyond the plan limit routes to plans too', (t) async {
    final shared = <String>[];
    await _pump(
      t,
      _over(
        admin: FakeMemberAdminRepository(memberLimitReached: true),
        shared: shared,
      ),
    );
    await t.tap(find.text('লিংক পাঠান (৭ দিন চলবে)'));
    await _settle(t);
    expect(find.text('PLANS'), findsOneWidget);
    expect(shared, isEmpty);
  });

  testWidgets('send link creates an invite and shares the join URL', (t) async {
    final admin = FakeMemberAdminRepository();
    final shared = <String>[];
    await _pump(t, _over(admin: admin, shared: shared));
    await t.tap(find.text('লিংক পাঠান (৭ দিন চলবে)'));
    await _settle(t);
    expect(admin.calls, ['inviteLink member']);
    expect(shared, [
      'আমাদের পরিবারে যোগ দিন: https://amarporibar.app/join/tok123',
    ]);
  });

  test('normalizeInvitePhone accepts Bangla digits and 88 prefixes', () {
    expect(normalizeInvitePhone('০১৭১২-৩৪৫৬৭৮'), '01712345678');
    expect(normalizeInvitePhone('+8801712345678'), '01712345678');
    expect(normalizeInvitePhone('01212345678'), isNull);
    expect(normalizeInvitePhone('0171234567'), isNull);
  });
}
