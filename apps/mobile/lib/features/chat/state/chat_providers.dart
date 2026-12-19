import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:http/http.dart' as http;

import '../../../data/api/api_providers.dart';
import '../../../data/realtime/realtime_providers.dart';
import '../../../presentation/providers/providers.dart';
import '../../family/state/active_family.dart';
import '../../family/state/family_providers.dart';
import '../data/chat_repository.dart';
import '../data/local_chat_repository.dart';
import '../data/media_uploader.dart';

export '../data/chat_repository.dart';

/// Uploads voice notes: presign, `PUT`, confirm (T-MOB-45).
final mediaUploaderProvider = Provider<MediaUploader>((ref) {
  final client = http.Client();
  ref.onDispose(client.close);
  return HttpMediaUploader(ref.watch(commsApiProvider), client);
});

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
    uploader: ref.watch(mediaUploaderProvider),
  );
  ref.onDispose(repo.dispose);
  // Outbox (T-MOB-40): send what was queued on app start and whenever the network comes back
  // (reconnects also flush through catchUp).
  unawaited(repo.flushOutbox().catchError((Object _) {}));
  final net = ref.watch(connectivityChangesProvider).listen(
    (up) {
      if (up) unawaited(repo.flushOutbox().catchError((Object _) {}));
    },
    onError: (Object _) {}, // no plugin (tests, desktop)
  );
  ref.onDispose(net.cancel);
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

// ---------------------------------------------------------------- typing (T-MOB-40)

/// Sends `typing` for a conversation; offline it is dropped. Tests override it.
final Provider<void Function(String conversationId)> chatTypingSenderProvider =
    Provider<void Function(String conversationId)>((ref) {
  final client = ref.watch(realtimeClientProvider);
  return (conversationId) => unawaited(
        client
            .send(ClientFrame.typing(conversationId))
            .catchError((Object _) {}),
      );
});

/// `typing` events from the socket.
final Provider<Stream<TypingEvent>> chatTypingEventsProvider =
    Provider<Stream<TypingEvent>>(
  (ref) => ref
      .watch(realtimeClientProvider)
      .events
      .where((e) => e is TypingEvent)
      .cast<TypingEvent>(),
);
