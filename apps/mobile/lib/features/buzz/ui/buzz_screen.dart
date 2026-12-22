import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money_format.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/theme/tokens.dart';
import '../../../core/theme/ui_scale.dart';
import '../../../core/vibration/vibration_engine.dart';
import '../../../domain/models/member.dart';
import '../../../presentation/providers/auth_provider.dart';
import '../../../ui/app_header.dart';
import '../../../ui/banner_strip.dart';
import '../../../ui/member_avatar.dart';
import '../../family/state/family_providers.dart';
import '../../presence/state/presence_provider.dart';
import '../state/buzz_providers.dart';

/// What opens screen 2 preselected: from a member sheet (`to`), a budget alert (`phrase`
/// `budget_over`, FR-BUD-06) or the chat.
class BuzzArgs {
  const BuzzArgs({this.recipientIds, this.phraseId});

  final List<String>? recipientIds;

  /// A phrase id, or (older links) its text in either language.
  final String? phraseId;

  /// `?to=<userId>[,<userId>]&phrase=<id or text>`.
  factory BuzzArgs.fromQuery(Map<String, String> q) => BuzzArgs(
        recipientIds: q['to']
            ?.split(',')
            .map((s) => s.trim())
            .where((s) => s.isNotEmpty)
            .toList(),
        phraseId: q['phrase'],
      );
}

/// Older short ids used by links.
const _phraseAliases = {'budget': 'budget_over'};

/// The catalogue id for [raw] (an id, an alias, or a phrase text), or null.
String? resolvePhraseId(String? raw, List<Phrase> phrases) {
  if (raw == null || raw.isEmpty) return null;
  final id = _phraseAliases[raw] ?? raw;
  for (final p in phrases) {
    if (p.id == id || p.textBn == raw || p.textEn == raw) return p.id;
  }
  return null;
}

/// "আম্মু" → "আম্মুর", "তানভীর" → "তানভীরের"; English "Ammu's".
String possessiveName(String name, Locale locale) {
  if (locale.languageCode == 'en') return "$name's";
  if (name.isEmpty) return name;
  const vowelEnds = 'ািীুূৃেৈোৌঅআইঈউঊএঐওঔ';
  final last = String.fromCharCode(name.runes.last);
  if (RegExp(r'[ঀ-৿]').hasMatch(last)) {
    return vowelEnds.contains(last) ? '$nameর' : '$nameের';
  }
  return '$name-এর';
}

/// Screen 2 "কম্পন পাঠান" (T-MOB-41, FR-NUDGE-01, -05, -06; board Buzz.dc.html): who, which
/// phrase, how strong, then one amber button. Viewers can send too (SRS roles table).
class BuzzScreen extends ConsumerStatefulWidget {
  const BuzzScreen({super.key, this.args = const BuzzArgs()});

  final BuzzArgs args;

  @override
  ConsumerState<BuzzScreen> createState() => _BuzzScreenState();
}

/// Vibration preview patterns and labels per segment.
const _intensities = [Intensity.soft, Intensity.medium, Intensity.strong];

class _BuzzScreenState extends ConsumerState<BuzzScreen> {
  /// Null until the user changes the default.
  List<String>? _picked;
  String? _pickedPhrase;
  Intensity _intensity = Intensity.medium;
  bool _sending = false;
  String? _error;

  List<String> _selected(List<Member> people) {
    final picked = _picked;
    if (picked != null) return picked;
    final ids = people.map((m) => m.userId).toSet();
    final fromArgs =
        (widget.args.recipientIds ?? const []).where(ids.contains).toList();
    if (fromArgs.isNotEmpty) return fromArgs;
    return people.isEmpty ? const [] : [people.first.userId];
  }

  void _toggle(List<Member> people, String id) {
    final now = _selected(people);
    if (now.contains(id)) {
      if (now.length == 1) return; // at least one recipient
      setState(() {
        _picked = [...now]..remove(id);
        _error = null;
      });
    } else {
      setState(() {
        _picked = [...now, id];
        _error = null;
      });
    }
  }

  void _pickPhrase(Phrase p) {
    setState(() {
      _pickedPhrase = p.id;
      _error = null;
    });
    if (ref.read(uiScaleProvider) == UiScale.simple) {
      final locale = Localizations.localeOf(context);
      unawaited(ref.read(voiceServiceProvider).speak(p.textFor(locale)));
    }
  }

  void _pickIntensity(Intensity i) {
    setState(() => _intensity = i);
    unawaited(ref.read(vibrationEngineProvider).play(i)); // live preview
  }

  Future<void> _send(List<String> recipients, Phrase phrase) async {
    if (_sending || recipients.isEmpty) return;
    final l10n = context.l10n;
    final messenger = ScaffoldMessenger.maybeOf(context);
    final navigator = Navigator.of(context);
    setState(() {
      _sending = true;
      _error = null;
    });
    try {
      await ref.read(nudgeRepositoryProvider).send(
            recipientIds: recipients,
            phraseId: phrase.id,
            intensity: _intensity,
          );
      messenger?.showSnackBar(SnackBar(content: Text(l10n.buzz_sent)));
      if (mounted) await navigator.maybePop();
    } on NudgeRateLimited {
      if (mounted) setState(() => _error = l10n.buzz_rateLimited);
    } catch (_) {
      if (mounted) setState(() => _error = l10n.buzz_failed);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final locale = Localizations.localeOf(context);
    final me = ref.watch(myUserIdProvider).valueOrNull;
    final members = ref.watch(membersProvider).valueOrNull ?? const <Member>[];
    final people = [
      for (final m in members)
        if (m.userId != me) m,
    ];
    final phrases = ref.watch(nudgePhrasesProvider).valueOrNull ?? const [];
    final presence = ref.watch(presenceProvider);
    final numerals = ref.watch(numeralStyleProvider);

    final selected = _selected(people);
    final chosen = [
      for (final m in people)
        if (selected.contains(m.userId)) m,
    ];
    final phraseId = _pickedPhrase ??
        resolvePhraseId(widget.args.phraseId, phrases) ??
        (phrases.isEmpty ? null : phrases.first.id);
    final phrase = phrases.where((p) => p.id == phraseId).firstOrNull;
    final quiet = [
      for (final m in chosen)
        if (presence[m.userId]?.quietNow ?? false) m.name,
    ];

    String sendLabel() {
      if (chosen.length == 1) return l10n.buzz_sendOne(chosen.single.name);
      final n = '${chosen.length}';
      return l10n.buzz_sendMany(
        numerals == NumeralStyle.bangla ? toBanglaDigits(n) : n,
      );
    }

    String? caption() {
      final p = phrase;
      if (p == null || chosen.isEmpty) return null;
      final text = p.textFor(locale);
      return chosen.length == 1
          ? l10n.buzz_captionOne(
              possessiveName(chosen.single.name, locale),
              text,
            )
          : l10n.buzz_captionMany(text);
    }

    final canSend = chosen.isNotEmpty && phrase != null && !_sending;
    final captionText = caption();

    return Scaffold(
      backgroundColor: AppTokens.bg,
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.only(top: 16),
              child: AppHeader(title: l10n.buzz_title),
            ),
            Expanded(
              child: SingleChildScrollView(
                padding: const EdgeInsets.symmetric(horizontal: 20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      l10n.buzz_subtitle,
                      style: const TextStyle(
                        fontSize: 15,
                        color: AppTokens.muted,
                      ),
                    ),
                    const SizedBox(height: 16),
                    _Heading(l10n.buzz_who),
                    const SizedBox(height: 8),
                    if (people.isEmpty && members.isNotEmpty)
                      Text(
                        l10n.buzz_noMembers,
                        style: const TextStyle(
                          fontSize: 16,
                          color: AppTokens.muted,
                        ),
                      )
                    else
                      SingleChildScrollView(
                        scrollDirection: Axis.horizontal,
                        clipBehavior: Clip.none,
                        child: Padding(
                          padding: const EdgeInsets.symmetric(vertical: 8),
                          child: Row(
                            children: [
                              for (final (i, m) in people.indexed) ...[
                                if (i > 0) const SizedBox(width: 10),
                                _RecipientTile(
                                  member: m,
                                  selected: selected.contains(m.userId),
                                  onTap: () => _toggle(people, m.userId),
                                ),
                              ],
                            ],
                          ),
                        ),
                      ),
                    const SizedBox(height: 10),
                    _Heading(l10n.buzz_what),
                    const SizedBox(height: 8),
                    for (var r = 0; r < phrases.length; r += 2) ...[
                      if (r > 0) const SizedBox(height: 10),
                      Row(
                        children: [
                          for (var c = r; c < r + 2; c++) ...[
                            if (c > r) const SizedBox(width: 10),
                            Expanded(
                              child: c < phrases.length
                                  ? _PhraseCell(
                                      phrase: phrases[c],
                                      text: phrases[c].textFor(locale),
                                      selected: phrases[c].id == phraseId,
                                      onTap: () => _pickPhrase(phrases[c]),
                                    )
                                  : const SizedBox.shrink(),
                            ),
                          ],
                        ],
                      ),
                    ],
                    const SizedBox(height: 18),
                    _Heading(l10n.buzz_howStrong),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        for (final (k, i) in _intensities.indexed) ...[
                          if (k > 0) const SizedBox(width: 10),
                          Expanded(
                            child: _Segment(
                              label: switch (i) {
                                Intensity.soft => l10n.buzz_soft,
                                Intensity.medium => l10n.buzz_medium,
                                Intensity.strong => l10n.buzz_strong,
                              },
                              selected: _intensity == i,
                              onTap: () => _pickIntensity(i),
                            ),
                          ),
                        ],
                      ],
                    ),
                    const SizedBox(height: 16),
                  ],
                ),
              ),
            ),
            if (quiet.isNotEmpty)
              BannerStrip(
                kind: BannerKind.warn,
                text: l10n.buzz_quietNote(quiet.join(', ')),
              ),
            if (_error != null)
              BannerStrip(kind: BannerKind.error, text: _error!),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 28),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  _SendButton(
                    label: chosen.isEmpty ? l10n.buzz_title : sendLabel(),
                    busy: _sending,
                    onPressed: canSend
                        ? () => _send(
                              [for (final m in chosen) m.userId],
                              phrase,
                            )
                        : null,
                  ),
                  if (captionText != null) ...[
                    const SizedBox(height: 8),
                    Text(
                      captionText,
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                        fontSize: 13,
                        color: AppTokens.muted,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _Heading extends StatelessWidget {
  const _Heading(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Semantics(
        header: true,
        child: Text(
          text,
          style: const TextStyle(
            fontSize: 18,
            fontWeight: FontWeight.w600,
            color: AppTokens.ink,
          ),
        ),
      );
}

/// 64 dp avatar with presence dot; when selected a 3 dp green ring 4 dp outside it, a tick and
/// the name in bold green.
class _RecipientTile extends StatelessWidget {
  const _RecipientTile({
    required this.member,
    required this.selected,
    required this.onTap,
  });

  static const double size = 64;

  final Member member;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      selected: selected,
      label: member.name,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: SizedBox(
          width: 76,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Stack(
                clipBehavior: Clip.none,
                children: [
                  MemberAvatar(m: member, size: size, live: true),
                  if (selected)
                    const Positioned(
                      left: -7,
                      top: -7,
                      right: -7,
                      bottom: -7,
                      child: IgnorePointer(
                        child: DecoratedBox(
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            border: Border.fromBorderSide(
                              BorderSide(color: AppTokens.green, width: 3),
                            ),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 10),
              ExcludeSemantics(
                child: Text(
                  selected ? '✓ ${member.name}' : member.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 14,
                    fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                    color: selected ? AppTokens.green : AppTokens.ink,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

IconData phraseIcon(String phraseId) => switch (phraseId) {
      'come_eat' => Icons.restaurant,
      'call_me' => Icons.phone_outlined,
      'come_home' => Icons.home_outlined,
      'log_expense' => Icons.account_balance_wallet_outlined,
      'take_medicine' => Icons.medication_outlined,
      'just_calling' => Icons.schedule,
      'budget_over' => Icons.savings_outlined,
      _ => Icons.vibration,
    };

class _PhraseCell extends StatelessWidget {
  const _PhraseCell({
    required this.phrase,
    required this.text,
    required this.selected,
    required this.onTap,
  });

  final Phrase phrase;
  final String text;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final fg = selected ? AppTokens.green : AppTokens.ink;
    return _Choice(
      height: 72,
      radius: 20,
      selected: selected,
      label: text,
      onTap: onTap,
      child: Row(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Icon(phraseIcon(phrase.id), size: 26, color: fg),
          const SizedBox(width: 8),
          Flexible(
            child: Text(
              text,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 17,
                fontWeight: selected ? FontWeight.w700 : FontWeight.w600,
                color: fg,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _Segment extends StatelessWidget {
  const _Segment({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => _Choice(
        height: 56,
        radius: 16,
        selected: selected,
        label: label,
        onTap: onTap,
        child: Text(
          label,
          style: TextStyle(
            fontSize: 16,
            fontWeight: selected ? FontWeight.w700 : FontWeight.w600,
            color: selected ? AppTokens.green : AppTokens.ink,
          ),
        ),
      );
}

/// A choice box: selected = green tint with a 3 dp green border, else white with a 2 dp border.
class _Choice extends StatelessWidget {
  const _Choice({
    required this.height,
    required this.radius,
    required this.selected,
    required this.label,
    required this.onTap,
    required this.child,
  });

  final double height;
  final double radius;
  final bool selected;
  final String label;
  final VoidCallback onTap;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final shape = RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(radius),
      side: selected
          ? const BorderSide(color: AppTokens.green, width: 3)
          : const BorderSide(color: AppTokens.inputBorder, width: 2),
    );
    return Semantics(
      button: true,
      selected: selected,
      label: label,
      excludeSemantics: true,
      child: Material(
        color: selected ? AppTokens.greenTint : AppTokens.white,
        shape: shape,
        child: InkWell(
          customBorder: shape,
          onTap: onTap,
          child: SizedBox(
            height: height,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 8),
              child: Center(child: child),
            ),
          ),
        ),
      ),
    );
  }
}

/// Amber 72 dp pill (board: "আম্মুকে কম্পন পাঠান").
class _SendButton extends StatelessWidget {
  const _SendButton({
    required this.label,
    required this.busy,
    required this.onPressed,
  });

  final String label;
  final bool busy;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    final enabled = onPressed != null;
    return Semantics(
      button: true,
      enabled: enabled,
      label: label,
      excludeSemantics: true,
      child: Material(
        color: enabled || busy ? AppTokens.amber : AppTokens.amberTint,
        shape: const StadiumBorder(),
        child: InkWell(
          customBorder: const StadiumBorder(),
          onTap: onPressed,
          child: SizedBox(
            height: 72,
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                if (busy)
                  const SizedBox(
                    width: 26,
                    height: 26,
                    child: CircularProgressIndicator(
                      strokeWidth: 3,
                      color: AppTokens.ink,
                    ),
                  )
                else
                  const Icon(Icons.vibration, size: 30, color: AppTokens.ink),
                const SizedBox(width: 10),
                Flexible(
                  child: Text(
                    label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 22,
                      fontWeight: FontWeight.w700,
                      color: AppTokens.ink,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
