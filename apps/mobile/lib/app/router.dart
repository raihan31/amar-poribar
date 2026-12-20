import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../features/accounts/ui/accounts_screen.dart';
import '../features/ask/ui/ask_screen.dart';
import '../features/auth/ui/login_screen.dart';
import '../features/auth/ui/session_expired_screen.dart';
import '../features/billing/ui/invoices_screen.dart';
import '../features/billing/ui/plans_screen.dart';
import '../features/dhar/ui/dhar_screen.dart';
import '../features/budgets/ui/budgets_screen.dart';
import '../features/budgets/ui/festival_new_screen.dart';
import '../features/buzz/ui/buzz_screen.dart';
import '../features/buzz/ui/incoming_buzz_screen.dart';
import '../features/call/ui/call_screen.dart';
import '../features/categories/ui/categories_screen.dart';
import '../features/chat/ui/chat_screen.dart';
import '../features/chat/ui/conversation_list_screen.dart';
import '../features/chat/ui/video_message_screen.dart';
import '../features/chat/ui/voice_note_screen.dart';
import '../features/dhar/ui/dhar_screen.dart';
import '../features/entry/domain/rule_candidate.dart';
import '../features/entry/ui/category_picker_screen.dart';
import '../features/entry/ui/learned_rules_screen.dart';
import '../features/entry/ui/sms_paste_screen.dart';
import '../features/entry/ui/voice_entry_screen.dart';
import '../features/family/ui/family_screen.dart';
import '../features/family/ui/family_switch_screen.dart';
import '../features/family/ui/join_screen.dart';
import '../features/home/ui/home_screen.dart';
import '../features/notifications/ui/notifications_screen.dart';
import '../features/onboarding/ui/consent_screen.dart';
import '../features/onboarding/ui/policy_screen.dart';
import '../features/onboarding/ui/tutorial_screen.dart';
import '../features/onboarding/ui/welcome_screen.dart';
import '../features/privacy/ui/delete_account_screen.dart';
import '../features/receipt/ui/receipt_screen.dart';
import '../features/recurring/ui/recurring_screen.dart';
import '../features/reports/ui/remit_screen.dart';
import '../features/reports/ui/reports_screen.dart';
import '../features/settings/ui/profile_screen.dart';
import '../features/settings/ui/settings_screen.dart';
import '../features/shopping/ui/bazaar_screen.dart';
import '../features/summary/ui/summary_screen.dart';
import '../features/sync/ui/sync_status_screen.dart';
import '../features/transactions/ui/add_expense_screen.dart';
import '../features/transactions/ui/transaction_detail_screen.dart';
import '../features/transactions/ui/transactions_screen.dart';
import '../features/voice/ui/voice_fallback_screen.dart';
import '../presentation/providers/auth_provider.dart';
import 'redirects.dart';
import 'screens.dart';
import 'shell.dart';

export 'redirects.dart' show Routes;

/// Builds the stand-in for routes whose screens are not written yet. Tests override it.
final placeholderBuilderProvider = Provider<Widget Function(String routeName)>(
  (ref) => (name) => PlaceholderScreen(name),
);

/// Feeds a link (notification tap, invite, call) into the router.
final deepLinkProvider = Provider<void Function(String location)>(
  (ref) => (location) => ref.read(routerProvider).go(location),
);

/// The root navigator; calls use its context for permission explainers (T-MOB-70).
final rootNavigatorKeyProvider = Provider<GlobalKey<NavigatorState>>(
  (ref) => GlobalKey<NavigatorState>(debugLabel: 'root'),
);

final routerProvider = Provider<GoRouter>((ref) {
  final rootKey = ref.watch(rootNavigatorKeyProvider);
  final refresh = ValueNotifier<int>(0);
  void poke(Object? _, Object? __) => refresh.value++;
  ref.listen(authProvider, poke);
  ref.listen(welcomeDoneProvider, poke);
  ref.listen(tutorialDoneProvider, poke);
  ref.listen(consentCurrentProvider, poke);

  Widget placeholder(String name) => ref.read(placeholderBuilderProvider)(name);

  GoRoute simple(String path, Widget Function(GoRouterState s) build) =>
      GoRoute(
        path: path,
        parentNavigatorKey: rootKey,
        builder: (context, state) => build(state),
      );
  GoRoute stub(String path) => simple(path, (_) => placeholder(path));
  GoRoute tab(String path, Widget Function() build) =>
      GoRoute(path: path, builder: (context, state) => build());

  final router = GoRouter(
    navigatorKey: rootKey,
    initialLocation: Routes.home,
    refreshListenable: refresh,
    redirect: (context, state) => redirect(ref, state),
    errorBuilder: (context, state) => const ErrorScreen(),
    routes: [
      simple(Routes.welcome, (_) => const WelcomeScreen()),
      simple(
        Routes.login,
        (s) => LoginScreen(from: s.uri.queryParameters['from']),
      ),
      simple(
        Routes.loginCode,
        (s) => LoginScreen(
          phase: LoginPhase.code,
          from: s.uri.queryParameters['from'],
        ),
      ),
      simple(
        Routes.consent,
        (s) => ConsentScreen(
          createOnly: s.uri.queryParameters['mode'] == 'create',
        ),
      ),
      simple(Routes.join, (s) => JoinScreen(token: s.pathParameters['token']!)),
      simple(Routes.tutorial, (_) => const TutorialScreen()),
      simple(
        Routes.sessionExpired,
        (s) => SessionExpiredScreen(from: s.uri.queryParameters['from']),
      ),
      StatefulShellRoute.indexedStack(
        builder: (context, state, shell) => AppShell(navigationShell: shell),
        branches: [
          StatefulShellBranch(
            routes: [tab(Routes.home, () => const HomeScreen())],
          ),
          StatefulShellBranch(
            routes: [tab(Routes.talk, () => const ConversationListScreen())],
          ),
          StatefulShellBranch(
            routes: [tab(Routes.list, () => const TransactionsScreen())],
          ),
          StatefulShellBranch(
            routes: [tab(Routes.budget, () => const BudgetsScreen())],
          ),
          StatefulShellBranch(
            routes: [tab(Routes.family, () => const FamilyScreen())],
          ),
        ],
      ),
      simple(
        Routes.buzz,
        (s) => BuzzScreen(
          args: s.extra is BuzzArgs
              ? s.extra! as BuzzArgs
              : BuzzArgs.fromQuery(s.uri.queryParameters),
        ),
      ),
      simple(
        Routes.buzzIncoming,
        (s) => IncomingBuzzScreen(nudgeId: s.pathParameters['nudgeId']!),
      ),
      simple(
        Routes.conversation,
        (s) => ChatScreen(conversationId: s.pathParameters['conversationId']!),
      ),
      simple(
        Routes.voiceNote,
        (s) => VoiceNoteScreen(
          conversationId: s.pathParameters['conversationId']!,
        ),
      ),
      simple(
        Routes.videoMessage,
        (s) => VideoMessageScreen(
          conversationId: s.pathParameters['conversationId']!,
        ),
      ),
      simple(
        Routes.call,
        (s) => CallScreen(callId: s.pathParameters['callId']!),
      ),
      simple(
        Routes.add,
        (s) => AddExpenseScreen(
          prefill: s.extra is AddExpensePrefill
              ? s.extra! as AddExpensePrefill
              : null,
        ),
      ),
      simple(Routes.addVoice, (_) => const VoiceEntryScreen()),
      simple(
        Routes.addSms,
        (s) => SmsPasteScreen(initialText: s.uri.queryParameters['text']),
      ),
      simple(
        Routes.addCategory,
        (s) => s.extra is CategoryPickerArgs
            ? CategoryPickerScreen(args: s.extra! as CategoryPickerArgs)
            : const ErrorScreen(),
      ),
      simple(
        Routes.txn,
        (s) => TransactionDetailScreen(id: s.pathParameters['id']!),
      ),
      simple(
        Routes.txnEdit,
        (s) => AddExpenseScreen(editId: s.pathParameters['id']!),
      ),
      simple(
        Routes.receipt,
        (s) => ReceiptScreen(pendingId: s.uri.queryParameters['pending']),
      ),
      simple(
        Routes.ruleLearn,
        (s) => LearnedRulesScreen(
          offer: s.extra is RuleOffer ? s.extra! as RuleOffer : null,
        ),
      ),
      simple(Routes.voiceFallback, (_) => const VoiceFallbackScreen()),
      simple(Routes.summary, (_) => const SummaryScreen()),
      simple(Routes.ask, (_) => const AskScreen()),
      simple(Routes.settings, (_) => const SettingsScreen()),
      simple(Routes.profile, (_) => const ProfileScreen()),
      simple(Routes.consentPolicy, (_) => const PolicyScreen()),
      simple(Routes.accounts, (_) => const AccountsScreen()),
      simple(Routes.categories, (_) => const CategoriesScreen()),
      simple(Routes.recurring, (_) => const RecurringScreen()),
      simple(Routes.festivalNew, (_) => const FestivalNewScreen()),
      simple(Routes.reports, (_) => const ReportsScreen()),
      simple(Routes.remit, (_) => const RemitScreen()),
      simple(Routes.plans, (_) => const PlansScreen()),
      simple(Routes.invoices, (_) => const InvoicesScreen()),
      simple(
        Routes.billingReturn,
        (s) => PlansScreen(
          returnPaymentId: s.uri.queryParameters['paymentId'] ?? '',
          returnStatus: s.uri.queryParameters['status'],
        ),
      ),
      simple(Routes.dhar, (_) => const DharScreen()),
      simple(Routes.families, (_) => const FamilySwitchScreen()),
      simple(Routes.notifications, (_) => const NotificationsScreen()),
      simple(Routes.sync, (_) => const SyncStatusScreen()),
      simple(Routes.bazaar, (_) => const BazaarScreen()),
      simple(Routes.deleteAccount, (_) => const DeleteAccountScreen()),
      stub(Routes.simple),
    ],
  );
  ref.onDispose(() {
    router.dispose();
    refresh.dispose();
  });
  return router;
});
