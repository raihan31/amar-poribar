import 'dart:io';

import 'package:amar_poribar/core/audio/voice_player.dart';
import 'package:amar_poribar/core/net/network_kind.dart';
import 'package:amar_poribar/features/chat/data/fake_chat_repository.dart';
import 'package:amar_poribar/features/chat/state/chat_providers.dart';
import 'package:amar_poribar/features/chat/state/media_cache_provider.dart';
import 'package:amar_poribar/features/chat/ui/chat_screen.dart';
import 'package:amar_poribar/features/chat/widgets/voice_bubble.dart';
import 'package:amar_poribar/features/settings/state/preferences_controller.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/fake_chat_media.dart';
import '../../helpers/pump_app.dart';

class _Network implements NetworkStatus {
  _Network(this.kind);

  final NetworkKind kind;

  @override
  Future<NetworkKind> current() async => kind;

  @override
  Stream<NetworkKind> get changes => const Stream.empty();
}

Future<void> _pumpChat(
  WidgetTester tester,
  FakeChatMediaCache cache,
  FakeChatVoicePlayer player, {
  required NetworkKind network,
  bool autoDownload = true,
}) async {
  const id = FakeChatRepository.groupId;
  await pumpApp(
    tester,
    const ChatScreen(conversationId: id),
    overrides: [
      chatRepositoryProvider.overrideWithValue(
        FakeChatRepository(
          messages: [
            const ChatMessage(
              id: 'note',
              conversationId: id,
              senderId: 'u-dadi',
              kind: 'voice',
              mediaId: 'clip',
              durationMs: 18000,
              meta: {'bytes': 300000},
              createdAt: '2026-11-09T12:03:00Z',
            ),
          ],
        ),
      ),
      preferencesProvider.overrideWith(
        (ref) => PreferencesController(ref, autoLoad: false),
      ),
      wifiMediaAutoDownloadProvider.overrideWithValue(autoDownload),
      mediaCacheProvider.overrideWithValue(cache),
      networkStatusProvider.overrideWithValue(_Network(network)),
      voicePlayerProvider.overrideWithValue(player),
    ],
  );
  await tester.pumpAndSettle();
}

Finder _voiceIcon(IconData icon) => find.descendant(
      of: find.byType(VoiceBubble),
      matching: find.byIcon(icon),
    );

void main() {
  testWidgets('manual download shows remote, downloading, ready and playing',
      (tester) async {
    final semantics = tester.ensureSemantics();
    final cache = FakeChatMediaCache();
    final player = FakeChatVoicePlayer();
    addTearDown(player.dispose);
    await _pumpChat(tester, cache, player, network: NetworkKind.mobile);

    expect(find.text('নামান · ০.৩ এমবি'), findsOneWidget);
    expect(find.bySemanticsLabel('ভয়েস মেসেজ, দাদি, ০:১৮'), findsOneWidget);
    expect(cache.requests, 0);
    await tester.tap(_voiceIcon(Icons.file_download_outlined));
    await tester.pump();
    expect(_voiceIcon(Icons.downloading), findsOneWidget);

    cache.download.complete(File('downloaded.m4a'));
    await tester.pumpAndSettle();
    expect(_voiceIcon(Icons.play_arrow), findsOneWidget);
    expect(player.playCount, 0);

    await tester.tap(_voiceIcon(Icons.play_arrow));
    await tester.pumpAndSettle();
    expect(_voiceIcon(Icons.pause), findsOneWidget);
    expect(find.text('১×'), findsOneWidget);
    expect(player.playCount, 1);
    semantics.dispose();
  });

  for (final enabled in [true, false]) {
    testWidgets('Wi-Fi prefetch respects auto-download enabled=$enabled',
        (tester) async {
      final cache = FakeChatMediaCache();
      final player = FakeChatVoicePlayer();
      addTearDown(player.dispose);
      await _pumpChat(
        tester,
        cache,
        player,
        network: NetworkKind.wifi,
        autoDownload: enabled,
      );

      expect(cache.requests, enabled ? 1 : 0);
      if (enabled) {
        cache.download.complete(File('downloaded.m4a'));
        await tester.pumpAndSettle();
        expect(_voiceIcon(Icons.play_arrow), findsOneWidget);
        expect(player.playCount, 0);
      } else {
        expect(_voiceIcon(Icons.file_download_outlined), findsOneWidget);
      }
    });
  }
}
