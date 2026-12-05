import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../data/api/api_providers.dart';
import '../../../data/realtime/realtime_providers.dart';
import '../../../presentation/providers/providers.dart';
import '../../family/state/active_family.dart';
import '../../family/state/family_providers.dart';
import '../data/chat_repository.dart';
import '../data/local_chat_repository.dart';

export '../data/chat_repository.dart';

/// Chat of the active family (T-MOB-37), rebuilt when the family changes. Registered in
/// `realtimeCatchUpsProvider` so it fetches what was missed after every reconnect.
// Typed explicitly: realtime_providers.dart imports this file back (catch-up registration), and
// an inferred type would make that import cycle an inference cycle.
final Provider<ChatRepository> chatRepositoryProvider =
    Provider<ChatRepository>((ref) {
  final repo = LocalChatRepository(
    ref.watch(localStoreProvider).db,
    ref.watch(commsApiProvider),
    events: ref.watch(realtimeClientProvider).events,
    myUserId: () => ref.read(myUserIdProvider.future),
    familyId: ref.watch(activeFamilyProvider.select((f) => f?.id)),
  );
  ref.onDispose(repo.dispose);
  return repo;
});

final conversationsProvider = StreamProvider<List<ConversationSummary>>(
  (ref) => ref.watch(chatRepositoryProvider).watchConversations(),
);

/// Messages of one conversation, newest first.
final messagesProvider = StreamProvider.family<List<ChatMessage>, String>(
  (ref, conversationId) =>
      ref.watch(chatRepositoryProvider).watchMessages(conversationId),
);

final totalUnreadStreamProvider = StreamProvider<int>(
  (ref) => ref.watch(chatRepositoryProvider).watchTotalUnread(),
);

/// Unread chat messages across all conversations: the কথা tab badge (T-MOB-08).
final totalUnreadProvider = Provider<int>(
  (ref) => ref.watch(totalUnreadStreamProvider).valueOrNull ?? 0,
);
