import '../../../core/money/money.dart';
import '../../../core/money/money_format.dart';
import '../../../l10n/gen/app_localizations.dart';
import '../../settings/ui/profile_screen.dart' show reminderWords;
import '../data/chat_repository.dart';

/// Display name of a user id; empty when unknown.
typedef NameOf = String Function(String? userId);

/// Digits in the chosen style.
String chatDigits(String s, NumeralStyle style) =>
    style == NumeralStyle.bangla ? toBanglaDigits(s) : s;

/// "০:১৮" from milliseconds.
String chatDuration(int ms, NumeralStyle style) {
  final total = (ms / 1000).round().clamp(0, 1 << 31);
  final s = total % 60;
  return chatDigits('${total ~/ 60}:${s.toString().padLeft(2, '0')}', style);
}

/// Clock time of a message in Asia/Dhaka: "সন্ধ্যা ৬:০২".
String chatTime(AppLocalizations l10n, String iso, NumeralStyle style) {
  final at = DateTime.parse(iso).toUtc().add(const Duration(hours: 6));
  final hhmm =
      '${at.hour.toString().padLeft(2, '0')}:${at.minute.toString().padLeft(2, '0')}';
  return reminderWords(l10n, hhmm, style);
}

/// Possessive of a name: "দাদি" → "দাদির", "তানভীর" → "তানভীরের"; in English "Dadi's".
String possessive(String name, String languageCode) {
  if (name.isEmpty) return name;
  if (languageCode == 'en') return "$name's";
  final last = name.runes.last;
  // Ends in a vowel sign (া–ৌ) or an independent vowel (অ–ঔ): "র"; else "ের".
  final vowel =
      (last >= 0x09BE && last <= 0x09CC) || (last >= 0x0985 && last <= 0x0994);
  return vowel ? '$nameর' : '$nameের';
}

/// Receipt of my message in words (FR-CHAT-03); ticks only beside the word.
String receiptWords(AppLocalizations l10n, ChatReceipt r) => switch (r) {
      ChatReceipt.sending => l10n.chat_receiptSending,
      ChatReceipt.sent => '${l10n.chat_receiptSent} ✓',
      ChatReceipt.delivered => '${l10n.chat_receiptDelivered} ✓✓',
      ChatReceipt.read => '${l10n.chat_receiptRead} ✓✓',
      ChatReceipt.failed => l10n.chat_receiptFailed,
    };

String _s(Map<String, dynamic> meta, String key) {
  final v = meta[key];
  return v is String ? v : '';
}

/// What a system card says (FR-CHAT-05, FR-NUDGE-07, FR-VIDEO-07).
String cardText(
  AppLocalizations l10n,
  ChatMessage m,
  NameOf name,
  NumeralStyle style,
) {
  final meta = m.meta;
  String localizedFact(String key) {
    if (l10n.localeName.startsWith('en')) {
      final english = _s(meta, '${key}En');
      if (english.isNotEmpty) return english;
    }
    return _s(meta, key);
  }

  switch (meta['card']) {
    case 'nudge':
      return l10n.chat_cardBuzz(
        name(_s(meta, 'from')),
        name(_s(meta, 'to')),
        localizedFact('phrase'),
      );
    case 'nudge_reply':
      final reply = switch (_s(meta, 'reply')) {
        'coming' => l10n.chat_buzzReplyComing,
        'later' => l10n.chat_buzzReplyLater,
        'call' => l10n.chat_buzzReplyCall,
        final saved => saved,
      };
      return l10n.chat_cardBuzzReply(name(_s(meta, 'from')), reply);
    case 'expense':
      final paisa = meta['amountPaisa'];
      return l10n.chat_cardExpense(
        name(_s(meta, 'by')),
        localizedFact('category'),
        formatMoney(Money(paisa is num ? paisa.toInt() : 0), style: style),
      );
    case 'call':
      if (meta['outcome'] != 'completed') return l10n.chat_cardCallMissed;
      final caller = [
        _s(meta, 'initiatorId'),
        _s(meta, 'from'),
        _s(meta, 'by'),
        _s(meta, 'callerId'),
      ].firstWhere((s) => s.isNotEmpty, orElse: () => '');
      final sec = meta['durationSec'];
      return l10n.chat_cardCall(
        name(caller),
        chatDuration(((sec is num) ? sec.toInt() : 0) * 1000, style),
      );
    case 'member_joined':
      return l10n.chat_cardJoined(name(_s(meta, 'userId')));
  }
  return m.body ?? _s(meta, 'text');
}

/// FR-NUDGE-04: the buzz state the sender sees, in words; null when there is nothing to add.
String? buzzStateWords(AppLocalizations l10n, ChatMessage m, String? me) {
  if (m.meta['card'] != 'nudge' || me == null || m.meta['from'] != me) {
    return null;
  }
  return switch (m.meta['status']) {
    'delivered' => l10n.chat_buzzDelivered,
    'seen' || 'replied' => l10n.chat_buzzSeen,
    _ => null,
  };
}

/// The transaction an expense card opens, or null when it must not open (private or unknown).
String? expenseTxnId(ChatMessage m) {
  if (m.meta['card'] != 'expense') return null;
  if (m.meta['private'] == true || m.meta['hidden'] == true) return null;
  for (final k in const ['txnId', 'transactionId']) {
    final v = m.meta[k];
    if (v is String && v.isNotEmpty) return v;
  }
  return null;
}
