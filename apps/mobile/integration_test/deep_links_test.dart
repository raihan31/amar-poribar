// T-MOB-74: deep links and notification taps land on the right screen, signed in or not.
//
// Run: flutter test integration_test/deep_links_test.dart -d emulator-5554
//
// The app is the real `AmarPoribarApp` and router over in-memory fakes. A notification tap
// goes through the production path (`push.opened` -> `PushRouter` -> router); an OS link is fed
// to the router the way the platform hands it over.
//
// Decision: "stale/unknown id" has no per-screen "gone" page in the app, only the router's
// `ErrorScreen`, so the case uses an unknown link host and an unknown push payload path.
import 'package:amar_poribar/app/screens.dart';
import 'package:amar_poribar/core/push/foreground_handler.dart';
import 'package:amar_poribar/core/rtc/signaling.dart';
import 'package:amar_poribar/features/budgets/ui/budgets_screen.dart';
import 'package:amar_poribar/features/buzz/ui/incoming_buzz_screen.dart';
import 'package:amar_poribar/features/call/ui/incoming_call_screen.dart';
import 'package:amar_poribar/features/chat/ui/chat_screen.dart';
import 'package:amar_poribar/features/family/ui/join_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

import 'helpers/launch.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  for (final link in [
    'amarporibar://join/abc',
    'https://amarporibar.app/join/abc',
  ]) {
    testWidgets('cold start $link signed out: login, then join', (t) async {
      final app = await launchApp(t, auth: signedOutState);
      await app.openLink(t, link);
      expect(
        app.location,
        '/login?from=${Uri.encodeQueryComponent('/join/abc')}',
      );

      app.auth.set(signedInState);
      await t.pumpAndSettle();
      expect(app.location, '/join/abc');
      expect(find.byType(JoinScreen), findsOneWidget);
    });
  }

  testWidgets('buzz notification tap opens the incoming card', (t) async {
    final app = await launchApp(t);
    await app.tap(t, {'type': 'nudge', 'id': 'n1'}, settle: false);
    expect(app.path, '/buzz/incoming/n1');
    expect(find.byType(IncomingBuzzScreen), findsOneWidget);
  });

  testWidgets('chat message push opens the conversation', (t) async {
    final app = await launchApp(t);
    await app.tap(t, {'type': 'msg', 'conversationId': 'c1'});
    expect(app.path, '/talk/c1');
    expect(find.byType(ChatScreen), findsOneWidget);
  });

  testWidgets('call push opens the call, ringing', (t) async {
    final app = await launchApp(t);
    app.call.session.ring(
      const CallInvite('c9', from: 'u-tanvir', video: true),
    );
    await app.tap(t, {'type': 'call', 'callId': 'c9'});
    expect(app.path, '/call/c9');
    expect(find.byType(IncomingCallScreen), findsOneWidget);
    expect(find.byKey(const Key('incoming-call-accept')), findsOneWidget);
  });

  testWidgets('budget push opens the budget tab', (t) async {
    final app = await launchApp(t);
    await app.tap(t, {'type': 'budget'});
    expect(app.path, '/budget');
    expect(find.byType(BudgetsScreen), findsOneWidget);
  });

  testWidgets('stale or unknown link shows the error screen', (t) async {
    final app = await launchApp(t);
    await app.openLink(t, 'amarporibar://gone/zzz');
    expect(find.byType(ErrorScreen), findsOneWidget);

    // A local notification payload for an unknown target ends in the same place.
    await t.tap(find.byType(FilledButton));
    await t.pumpAndSettle();
    expect(app.path, '/home');
    app.router.go(routeForPayload('amarporibar://gone/zzz')!);
    await t.pumpAndSettle();
    expect(find.byType(ErrorScreen), findsOneWidget);
  });
}
