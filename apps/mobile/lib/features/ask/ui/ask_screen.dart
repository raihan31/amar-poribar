import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../app/redirects.dart';
import '../../../core/errors/error_mapper.dart';
import '../../../core/l10n/l10n_x.dart';
import '../../../core/speech/auto_speak.dart';
import '../../../core/theme/tokens.dart';
import '../../../core/theme/ui_scale.dart';
import '../../../data/api/api_exception.dart';
import '../../../presentation/providers/auth_provider.dart';
import '../../../ui/app_header.dart';
import '../../../ui/big_button.dart';
import '../../../ui/error_view.dart';
import '../../settings/state/ui_mode.dart';
import '../../voice/state/voice_capability_provider.dart';
import '../data/ask_repository.dart';
import '../state/ask_controller.dart';

/// B5: ask the family's figures a question by holding the microphone (FR-VOICE-08, FR-AI-10).
/// Board: Ask.dc.html. Route `/ask`.
class AskScreen extends ConsumerStatefulWidget {
  const AskScreen({super.key});

  static const double micSize = 104;
  static const double chipHeight = 52;
  static const double listenHeight = 56;

  @override
  ConsumerState<AskScreen> createState() => _AskScreenState();
}

class _AskScreenState extends ConsumerState<AskScreen> {
  bool _holding = false;
  bool _typing = false;
  final _text = TextEditingController();
  final _scroll = ScrollController();

  @override
  void dispose() {
    _text.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _ask(String q) async {
    await ref.read(askControllerProvider.notifier).ask(q);
    if (!mounted || !_scroll.hasClients) return;
    _scroll.jumpTo(_scroll.position.maxScrollExtent);
  }

  Future<void> _start() async {
    if (!await micMayListen(context, ref) || !mounted) return;
    setState(() => _holding = true);
    final voice = ref.read(voiceServiceProvider);
    await voice.stopSpeaking();
    await voice.listen(
      (t) {
        if (mounted) _ask(t);
      },
      onError: (_) {},
    );
  }

  Future<void> _stop() async {
    if (!_holding) return;
    setState(() => _holding = false);
    await ref.read(voiceServiceProvider).stopListening();
  }

  void _speak(String text) =>
      ref.read(voiceServiceProvider).speak(text).catchError((_) {});

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final s = ref.watch(askControllerProvider);
    final simple = ref.watch(uiModeProvider) == UiScale.simple;
    final latest = ref.read(askControllerProvider.notifier).latest;
    final suggestions = [l10n.ask_suggest1, l10n.ask_suggest2];

    return Scaffold(
      backgroundColor: AppTokens.bg,
      body: SafeArea(
        child: Column(
          children: [
            AppHeader(title: l10n.ask_title),
            Expanded(
              child: ListView(
                controller: _scroll,
                padding: const EdgeInsets.symmetric(horizontal: 20),
                children: [
                  Text(
                    l10n.ask_subtitle,
                    style: const TextStyle(
                      fontSize: 15,
                      color: AppTokens.muted,
                    ),
                  ),
                  for (final t in s.turns)
                    t.mine
                        ? _QuestionBubble(t.text)
                        : _AnswerCard(
                            key: const Key('ask_answer'),
                            answer: t.answer!,
                            label:
                                simple ? l10n.ask_listenAgain : l10n.ask_listen,
                            onListen: () => _speak(t.answer!.speechText),
                          ),
                  if (s.busy)
                    Padding(
                      padding: const EdgeInsets.only(top: 14),
                      child: Text(
                        l10n.ask_thinking,
                        key: const Key('ask_thinking'),
                        style: const TextStyle(
                          fontSize: 18,
                          color: AppTokens.muted,
                        ),
                      ),
                    ),
                  if (s.error != null) _failure(s.error!),
                  Padding(
                    padding: const EdgeInsets.only(top: 16),
                    child: Text(
                      l10n.ask_suggestTitle,
                      style: const TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        for (var i = 0; i < suggestions.length; i++)
                          _Chip(
                            key: Key('ask_chip_$i'),
                            label: suggestions[i],
                            onTap: () => _ask(suggestions[i]),
                          ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),
                ],
              ),
            ),
            if (latest != null && simple)
              AutoSpeak(
                key: const Key('ask_autospeak'),
                text: latest.speechText,
              ),
            _bottom(),
          ],
        ),
      ),
    );
  }

  Widget _failure(Object error) {
    final f = mapError(error);
    final l10n = context.l10n;
    if (error is ApiException && error.code == 'plan_required') {
      return Container(
        key: const Key('ask_upgrade'),
        margin: const EdgeInsets.only(top: 14),
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: AppTokens.amberTint,
          borderRadius: BorderRadius.circular(AppTokens.radiusCard),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              l10n.ask_upgradeTitle,
              style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 6),
            Text(
              l10n.ask_upgradeBody,
              style: const TextStyle(fontSize: 17, color: AppTokens.amberInk),
            ),
            const SizedBox(height: 12),
            BigButton(
              key: const Key('ask_upgrade_button'),
              label: l10n.ask_upgradeButton,
              style: BigButtonStyle.amber,
              onPressed: () => GoRouter.maybeOf(context)?.push(Routes.plans),
            ),
          ],
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.only(top: 14),
      child: ErrorView(key: const Key('ask_error'), kind: f.kind, failure: f),
    );
  }

  Widget _bottom() {
    final l10n = context.l10n;
    final busy = ref.watch(askControllerProvider).busy;
    if (_typing) {
      return Padding(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 16),
        child: Row(
          children: [
            Expanded(
              child: TextField(
                key: const Key('ask_field'),
                controller: _text,
                autofocus: true,
                style: const TextStyle(fontSize: 20),
                decoration: InputDecoration(hintText: l10n.ask_typeHint),
                onSubmitted: (_) => _sendTyped(),
              ),
            ),
            const SizedBox(width: 8),
            SizedBox(
              width: 120,
              child: BigButton(
                key: const Key('ask_send'),
                label: l10n.ask_send,
                onPressed: busy ? null : _sendTyped,
              ),
            ),
          ],
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 24, top: 8),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Semantics(
            button: true,
            label: l10n.ask_micLabel,
            excludeSemantics: true,
            child: GestureDetector(
              key: const Key('ask_mic'),
              onLongPressStart: (_) => _start(),
              onLongPressEnd: (_) => _stop(),
              onLongPressCancel: _stop,
              child: Container(
                width: AskScreen.micSize,
                height: AskScreen.micSize,
                decoration: BoxDecoration(
                  color: AppTokens.amber,
                  shape: BoxShape.circle,
                  boxShadow: [
                    BoxShadow(
                      color: AppTokens.amberTint,
                      spreadRadius: _holding ? 14 : 8,
                    ),
                  ],
                ),
                child: Icon(
                  _holding ? Icons.graphic_eq : Icons.mic,
                  size: 52,
                  color: AppTokens.ink,
                ),
              ),
            ),
          ),
          const SizedBox(height: 16),
          Text(
            _holding ? l10n.ask_listening : l10n.ask_holdToTalk,
            key: const Key('ask_caption'),
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 4),
          InkWell(
            key: const Key('ask_type'),
            onTap: () => setState(() => _typing = true),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: AppTokens.touchMin),
              child: Center(
                child: Text.rich(
                  TextSpan(
                    text: '${l10n.ask_or} ',
                    children: [
                      TextSpan(
                        text: l10n.ask_typeInstead,
                        style: const TextStyle(
                          decoration: TextDecoration.underline,
                        ),
                      ),
                    ],
                  ),
                  style: const TextStyle(fontSize: 14, color: AppTokens.muted),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  void _sendTyped() {
    final q = _text.text;
    _text.clear();
    _ask(q);
  }
}

class _QuestionBubble extends StatelessWidget {
  const _QuestionBubble(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Align(
        alignment: Alignment.centerRight,
        child: Container(
          margin: const EdgeInsets.only(top: 18),
          constraints: const BoxConstraints(maxWidth: 300),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          decoration: const BoxDecoration(
            color: AppTokens.green,
            borderRadius: BorderRadius.only(
              topLeft: Radius.circular(20),
              topRight: Radius.circular(20),
              bottomLeft: Radius.circular(20),
              bottomRight: Radius.circular(6),
            ),
          ),
          child: Text(
            text,
            style: const TextStyle(
              fontSize: 20,
              height: 1.35,
              color: AppTokens.white,
            ),
          ),
        ),
      );
}

class _AnswerCard extends StatelessWidget {
  const _AnswerCard({
    super.key,
    required this.answer,
    required this.label,
    required this.onListen,
  });

  final AskAnswer answer;
  final String label;
  final VoidCallback onListen;

  /// The answer with each figure in bold green.
  List<TextSpan> _spans() {
    var rest = answer.answer;
    final out = <TextSpan>[];
    for (final f in answer.figures) {
      final at = rest.indexOf(f);
      if (at < 0) continue;
      if (at > 0) out.add(TextSpan(text: rest.substring(0, at)));
      out.add(
        TextSpan(
          text: f,
          style: const TextStyle(
            fontWeight: FontWeight.w700,
            color: AppTokens.green,
          ),
        ),
      );
      rest = rest.substring(at + f.length);
    }
    if (rest.isNotEmpty) out.add(TextSpan(text: rest));
    return out;
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          margin: const EdgeInsets.only(top: 14),
          constraints: const BoxConstraints(maxWidth: 330),
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: AppTokens.white,
            border: Border.all(color: AppTokens.border),
            borderRadius: const BorderRadius.only(
              topLeft: Radius.circular(20),
              topRight: Radius.circular(20),
              bottomRight: Radius.circular(20),
              bottomLeft: Radius.circular(6),
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text.rich(
                TextSpan(children: _spans()),
                key: const Key('ask_answer_text'),
                style: const TextStyle(
                  fontSize: 22,
                  height: 1.45,
                  color: AppTokens.ink,
                ),
              ),
              const SizedBox(height: 12),
              Material(
                color: AppTokens.greenTint,
                shape: const StadiumBorder(),
                child: InkWell(
                  key: const Key('ask_listen'),
                  customBorder: const StadiumBorder(),
                  onTap: onListen,
                  child: SizedBox(
                    height: AskScreen.listenHeight,
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 20),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Icon(
                            Icons.volume_up_outlined,
                            size: 26,
                            color: AppTokens.green,
                          ),
                          const SizedBox(width: 8),
                          Text(
                            label,
                            style: const TextStyle(
                              fontSize: 17,
                              fontWeight: FontWeight.w700,
                              color: AppTokens.green,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Row(
            children: [
              const Icon(Icons.lock_outline, size: 18, color: AppTokens.muted),
              const SizedBox(width: 6),
              Flexible(
                child: Text(
                  l10n.ask_privacyNote,
                  style: const TextStyle(fontSize: 13, color: AppTokens.muted),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _Chip extends StatelessWidget {
  const _Chip({super.key, required this.label, required this.onTap});
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Material(
        color: AppTokens.white,
        shape: const StadiumBorder(
          side: BorderSide(color: AppTokens.inputBorder, width: 2),
        ),
        child: InkWell(
          customBorder: const StadiumBorder(),
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: AskScreen.chipHeight),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Flexible(
                    child: Text(
                      label,
                      style: const TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w600,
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
