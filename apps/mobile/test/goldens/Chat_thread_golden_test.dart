// ignore_for_file: file_names
import 'dart:io';

import 'package:amar_poribar/core/audio/voice_player.dart';
import 'package:amar_poribar/features/chat/data/fake_chat_repository.dart';
import 'package:amar_poribar/features/chat/state/chat_providers.dart';
import 'package:amar_poribar/features/chat/state/media_cache_provider.dart';
import 'package:amar_poribar/features/chat/ui/chat_screen.dart';

import '../helpers/fake_chat_media.dart';
import 'golden_config.dart';

/// Board: Chat.dc.html, in the board's order. 12:00 UTC = 18:00 in Dhaka.
const _g = FakeChatRepository.groupId;

const _thread = [
  ChatMessage(
    id: 'm1',
    conversationId: _g,
    senderId: 'u-ammu',
    kind: 'text',
    body: 'আজ বাজারে ইলিশ উঠেছে, নেব?',
    createdAt: '2026-11-09T12:02:00.000Z',
  ),
  ChatMessage(
    id: 'm2',
    conversationId: _g,
    senderId: 'u-dadi',
    kind: 'voice',
    mediaId: 'media-dadi',
    durationMs: 18000,
    createdAt: '2026-11-09T12:03:00.000Z',
  ),
  ChatMessage(
    id: 'm3',
    conversationId: _g,
    senderId: '',
    kind: 'nudge',
    meta: {
      'card': 'nudge',
      'from': 'u-abbu',
      'to': 'u-ammu',
      'phrase': 'খেতে আসুন',
    },
    createdAt: '2026-11-09T12:04:00.000Z',
  ),
  ChatMessage(
    id: 'm4',
    conversationId: _g,
    senderId: '',
    kind: 'expense',
    meta: {
      'card': 'expense',
      'by': 'u-ammu',
      'category': 'বাজার',
      'amountPaisa': 85000,
    },
    createdAt: '2026-11-09T12:04:30.000Z',
  ),
  ChatMessage(
    id: 'm5',
    conversationId: _g,
    senderId: 'u-abbu',
    kind: 'text',
    body: 'হ্যাঁ, দুই কেজি নিন।',
    createdAt: '2026-11-09T12:05:00.000Z',
    receipt: ChatReceipt.delivered,
  ),
  ChatMessage(
    id: 'm6',
    conversationId: _g,
    senderId: 'u-tanvir',
    kind: 'video',
    mediaId: 'media-tanvir',
    durationMs: 24000,
    createdAt: '2026-11-09T12:06:00.000Z',
  ),
];

void main() {
  final overrides = [
    chatClockProvider
        .overrideWithValue(() => DateTime.utc(2026, 11, 9, 12, 10)),
    chatRepositoryProvider.overrideWithValue(
      FakeChatRepository(messages: _thread),
    ),
    mediaCacheProvider.overrideWithValue(
      FakeChatMediaCache(file: File('cached-chat-media.m4a')),
    ),
    voicePlayerProvider.overrideWith((ref) {
      final player = FakeChatVoicePlayer();
      ref.onDispose(player.dispose);
      return player;
    }),
  ];
  goldenScreen(
    'Chat_thread',
    const ChatScreen(conversationId: _g),
    overrides: overrides,
  );
  goldenScreen(
    'Chat_thread',
    const ChatScreen(conversationId: _g),
    overrides: overrides,
    dark: true,
  );
}
