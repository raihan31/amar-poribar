import 'package:amar_poribar/data/api/api_client.dart';
import 'package:amar_poribar/data/auth/session_manager.dart';
import 'package:amar_poribar/data/auth/token_store.dart';
import 'package:amar_poribar/features/privacy/data/fake_privacy_repository.dart';
import 'package:amar_poribar/features/privacy/data/privacy_repository.dart';
import 'package:amar_poribar/features/privacy/state/privacy_providers.dart';
import 'package:amar_poribar/features/privacy/ui/delete_account_screen.dart';
import 'package:amar_poribar/features/settings/data/fake_profile_repository.dart';
import 'package:amar_poribar/features/settings/data/profile_repository.dart';
import 'package:amar_poribar/presentation/providers/auth_provider.dart';
import 'package:amar_poribar/ui/big_button.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../goldens/golden_config.dart';
import '../../helpers/pump_app.dart';

class SignedIn extends AuthNotifier {
  SignedIn()
      : super(
          ApiClient(baseUrl: 'http://x', token: 't'),
          SessionManager(
            store: MemoryTokenStore(),
            refresh: (_) async => throw UnimplementedError(),
          ),
        ) {
    state = const AuthState(loaded: true, token: 't');
  }

  bool out = false;

  @override
  Future<void> signOut() async {
    out = true;
    state = const AuthState(loaded: true);
  }
}

List<Override> _overrides(
  FakePrivacyRepository repo, {
  bool owner = false,
  List<Uri>? opened,
  SignedIn? auth,
}) =>
    [
      privacyRepositoryProvider.overrideWithValue(repo),
      profileRepositoryProvider.overrideWithValue(FakeProfileRepository()),
      ownerBlockProvider.overrideWith((ref) async => owner),
      exportPollIntervalProvider
          .overrideWithValue(const Duration(milliseconds: 100)),
      externalLinkLauncherProvider.overrideWithValue((u) async {
        opened?.add(u);
        return true;
      }),
      authProvider.overrideWith((ref) => auth ?? SignedIn()),
    ];

Finder get _delete => find.byKey(const Key('priv_delete'));

bool _enabled(WidgetTester t) => t.widget<BigButton>(_delete).onPressed != null;

void main() {
  // The fake profile phone is +8801712345678: last 3 digits 678.
  testWidgets('wrong digits keep the button disabled', (tester) async {
    final repo = FakePrivacyRepository();
    await pumpApp(
      tester,
      const DeleteAccountScreen(),
      overrides: _overrides(repo),
    );
    await tester.pumpAndSettle();

    final scroll = find.byType(Scrollable).first;
    await tester.scrollUntilVisible(_delete, 200, scrollable: scroll);
    expect(_enabled(tester), isFalse);

    await tester.enterText(find.byKey(const Key('priv_digits')), '123');
    await tester.pump();
    expect(_enabled(tester), isFalse);
    expect(find.text('শেষ ৩ সংখ্যা মিলছে না'), findsOneWidget);

    await tester.enterText(find.byKey(const Key('priv_digits')), '৬৭৮');
    await tester.pump();
    expect(_enabled(tester), isTrue);
    expect(repo.erasures, isEmpty);
  });

  testWidgets('owner with other members is blocked and sent to B4',
      (tester) async {
    await pumpApp(
      tester,
      const DeleteAccountScreen(),
      overrides: _overrides(FakePrivacyRepository(), owner: true),
    );
    await tester.pumpAndSettle();

    expect(find.text('আগে মালিকানা অন্য কাউকে দিন'), findsOneWidget);
    expect(find.byKey(const Key('priv_transfer')), findsOneWidget);
    expect(find.byKey(const Key('priv_digits')), findsNothing);
    expect(_delete, findsNothing);
  });

  testWidgets('export polls the status, then opens the link outside the app',
      (tester) async {
    final repo = FakePrivacyRepository(
      statuses: [ExportPhase.pending, ExportPhase.pending, ExportPhase.ready],
    );
    final opened = <Uri>[];
    await pumpApp(
      tester,
      const DeleteAccountScreen(),
      overrides: _overrides(repo, opened: opened),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('priv_export')));
    await tester.pump();
    await tester.pump();
    expect(
      find.text('আপনার তথ্য সাজানো হচ্ছে। একটু অপেক্ষা করুন'),
      findsOneWidget,
    );
    expect(opened, isEmpty);

    await tester.pump(const Duration(milliseconds: 100));
    await tester.pump(const Duration(milliseconds: 100));
    await tester.pump(const Duration(milliseconds: 100));
    await tester.pump();
    expect(repo.statusCalls, 3);
    expect(opened, [Uri.parse('https://files.example/export.zip')]);
    expect(find.text('আপনার তথ্য তৈরি। ডাউনলোড খুলছে'), findsOneWidget);
  });

  testWidgets('scheduling erasure shows the notice, then signs out',
      (tester) async {
    final repo = FakePrivacyRepository();
    final auth = SignedIn();
    await pumpApp(
      tester,
      const DeleteAccountScreen(),
      overrides: _overrides(repo, auth: auth),
    );
    await tester.pumpAndSettle();

    await tester.enterText(find.byKey(const Key('priv_digits')), '678');
    await tester.pump();
    await tester.scrollUntilVisible(
      _delete,
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(_delete);
    await tester.pumpAndSettle();

    expect(repo.erasures, ['678']);
    expect(
      find.text('৩০ দিনের মধ্যে মুছে যাবে। আবার ঢুকলে বাতিল হবে।'),
      findsOneWidget,
    );
    expect(auth.out, isFalse);

    await tester.tap(find.byKey(const Key('priv_done_ok')));
    await tester.pumpAndSettle();
    expect(auth.out, isTrue);
    expect(await repo.pendingErasure(), isNotNull);
  });

  testWidgets('the banner after the next login cancels the erasure',
      (tester) async {
    final repo = FakePrivacyRepository();
    await repo.scheduleErasure('678');
    await pumpApp(
      tester,
      const Scaffold(body: PendingErasureBanner()),
      overrides: _overrides(repo),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('priv_banner')), findsOneWidget);
    await tester.tap(find.byKey(const Key('priv_banner_cancel')));
    await tester.pumpAndSettle();

    expect(repo.cancels, 1);
    expect(await repo.pendingErasure(), isNull);
    expect(find.byKey(const Key('priv_banner')), findsNothing);
  });

  goldenScreen(
    'F7_delete_account',
    const DeleteAccountScreen(),
    overrides: _overrides(FakePrivacyRepository()),
  );
}
