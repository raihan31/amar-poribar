import 'package:amar_poribar/app/shell.dart' as shell;
import 'package:amar_poribar/data/realtime/realtime_providers.dart';
import 'package:amar_poribar/features/chat/data/fake_chat_repository.dart';
import 'package:amar_poribar/features/chat/state/chat_providers.dart';
import 'package:amar_poribar/features/notifications/data/inbox_repository.dart';
import 'package:amar_poribar/features/notifications/state/inbox_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('totalUnreadProvider (the tab badge) follows the chat repository',
      () async {
    final fake = FakeChatRepository();
    final c = ProviderContainer(
      overrides: [chatRepositoryProvider.overrideWithValue(fake)],
    );
    addTearDown(c.dispose);
    expect(identical(shell.totalUnreadProvider, totalUnreadProvider), isTrue);

    final sub = c.listen(totalUnreadProvider, (_, __) {});
    addTearDown(sub.close);
    await c.read(totalUnreadStreamProvider.future);
    expect(c.read(totalUnreadProvider), 2);

    await fake.markRead(FakeChatRepository.groupId, 'm6');
    for (var i = 0; i < 50 && c.read(totalUnreadProvider) != 0; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 1));
    }
    expect(c.read(totalUnreadProvider), 0);
  });

  test('chat repository is registered for realtime catch-up', () async {
    final fake = FakeChatRepository();
    final c = ProviderContainer(
      overrides: [
        chatRepositoryProvider.overrideWithValue(fake),
        inboxRepositoryProvider.overrideWithValue(FakeInboxRepository()),
      ],
    );
    addTearDown(c.dispose);
    for (final u in c.read(realtimeCatchUpsProvider)) {
      await u.catchUp();
    }
    expect(fake.calls, ['catchUp']);
  });
}
