import 'dart:ui' show Locale;

import 'package:amar_poribar/core/money/money_format.dart';
import 'package:amar_poribar/features/chat/data/chat_repository.dart';
import 'package:amar_poribar/features/chat/ui/chat_format.dart';
import 'package:amar_poribar/features/chat/widgets/event_card.dart';
import 'package:amar_poribar/l10n/gen/app_localizations.dart';
import 'package:flutter_test/flutter_test.dart';

ChatMessage _call(Map<String, dynamic> meta) => ChatMessage(
      id: 'm',
      conversationId: 'c',
      senderId: '',
      kind: 'call',
      meta: {'card': 'call', 'from': 'u-ammu', ...meta},
      createdAt: '2026-11-09T12:06:00.000Z',
    );

void main() {
  final l10n = lookupAppLocalizations(const Locale('bn'));
  const style = NumeralStyle.bangla;
  String text(Map<String, dynamic> meta) =>
      cardText(l10n, _call(meta), (id) => id ?? '', style);

  test('completed shows the duration in Bangla digits', () {
    expect(
      text({'outcome': 'completed', 'durationSec': 323}),
      'ভিডিও কল · ৫:২৩',
    );
  });

  test('missed, declined and busy have their own words', () {
    expect(text({'outcome': 'missed'}), 'মিস্ড কল');
    expect(text({'outcome': 'declined'}), 'কল ধরেননি');
    expect(text({'outcome': 'busy'}), 'ব্যস্ত ছিলেন');
  });

  test('an unknown outcome reads as missed', () {
    expect(text({'outcome': 'weird'}), 'মিস্ড কল');
  });

  test('call cards use the call look', () {
    expect(EventCard.kindOf('call'), EventCardKind.call);
  });
}
