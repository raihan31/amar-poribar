import 'package:amar_poribar/core/errors/error_mapper.dart';
import 'package:amar_poribar/core/theme/ui_scale.dart';
import 'package:amar_poribar/data/api/api_exception.dart';
import 'package:amar_poribar/features/chat/data/fake_chat_repository.dart';
import 'package:amar_poribar/features/chat/state/chat_providers.dart';
import 'package:amar_poribar/features/chat/ui/conversation_list_screen.dart';
import 'package:amar_poribar/ui/big_button.dart';
import 'package:amar_poribar/ui/empty_state.dart';
import 'package:amar_poribar/ui/error_view.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../helpers/pump_app.dart';

void main() {
  testWidgets('chat list empty renders EmptyState with its action', (t) async {
    await pumpApp(
      t,
      const ConversationListScreen(),
      overrides: [
        chatRepositoryProvider
            .overrideWithValue(FakeChatRepository(conversations: const [])),
      ],
    );
    await t.pumpAndSettle();
    expect(find.byType(EmptyState), findsOneWidget);
    expect(find.byType(BigButton), findsOneWidget);
  });

  testWidgets('EmptyState speaks its hint in Simple mode', (t) async {
    await pumpApp(
      t,
      const Scaffold(
        body: EmptyState(icon: Icons.inbox, message: 'কিছু নেই'),
      ),
      scale: UiScale.simple,
    );
    expect(find.text(EmptyState.speakHintText), findsOneWidget);
  });

  for (final k in FailureKind.values) {
    testWidgets('ErrorView ${k.name} shows a sentence and retries', (t) async {
      var n = 0;
      await pumpApp(
        t,
        Scaffold(body: ErrorView(kind: k, onRetry: () => n++)),
      );
      expect(find.byIcon(ErrorView.iconFor(k)), findsOneWidget);
      await t.tap(find.text('আবার চেষ্টা করুন'));
      expect(n, 1);
    });
  }

  testWidgets('ErrorView.from uses the mapped sentence', (t) async {
    await pumpApp(
      t,
      Scaffold(
        body: ErrorView.from(ApiException(429, 'x', code: 'ai_quota')),
      ),
    );
    expect(find.textContaining('স্মার্ট সাহায্যের সীমা'), findsOneWidget);
    expect(find.byType(BigButton), findsNothing);
  });
}
