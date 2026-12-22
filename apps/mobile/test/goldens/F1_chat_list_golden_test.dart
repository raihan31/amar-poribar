// ignore_for_file: file_names
import 'package:amar_poribar/features/chat/data/fake_chat_repository.dart';
import 'package:amar_poribar/features/chat/state/chat_providers.dart';
import 'package:amar_poribar/features/chat/ui/chat_screen.dart';
import 'package:amar_poribar/features/chat/ui/conversation_list_screen.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';
import 'package:amar_poribar/ui/bottom_tabs.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'golden_config.dart';

/// Board: ChatList.dc.html. The shell's tab bar (badge from `totalUnreadProvider`, as in
/// `AppShell`) is added so the whole 390 x 844 board is compared.
class _Screen extends ConsumerWidget {
  const _Screen();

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

/// The board's five rows: সবাই, আম্মু (voice), দাদি (buzz), তানভীর (video), আব্বু (expense).
const _abbu = ConversationSummary(
  id: 'c-abbu',
  familyId: 'f-rahim',
  kind: 'direct',
  title: 'আব্বু',
  otherUserId: 'u-abbu',
  lastKind: 'expense',
  lastPreview: 'বিদ্যুৎ বিল ৳ ২,৩৪০',
  lastAt: '2026-11-03T05:00:00.000Z',
);

void main() {
  final overrides = [
    // 12:10 UTC on Monday 9 November = 18:10 in Dhaka.
    chatClockProvider
        .overrideWithValue(() => DateTime.utc(2026, 11, 9, 12, 10)),
    chatRepositoryProvider.overrideWithValue(
      FakeChatRepository(
        conversations: const [
          ...FakeChatRepository.seedConversations,
          _abbu,
        ],
      ),
    ),
    // The board is seen by someone else in the family, so আব্বু is a row.
    myUserIdProvider.overrideWith((ref) async => 'u-mitu'),
  ];
  goldenScreen('F1_chat_list', const _Screen(), overrides: overrides);
  goldenScreen(
    'F1_chat_list',
    const _Screen(),
    overrides: overrides,
    dark: true,
  );
}
