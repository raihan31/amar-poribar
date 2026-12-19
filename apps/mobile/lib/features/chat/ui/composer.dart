import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../app/redirects.dart' show Routes;
import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/theme/tokens.dart';
import '../../buzz/ui/buzz_screen.dart' show BuzzArgs;
import '../state/chat_providers.dart';
import '../widgets/chat_palette.dart';
import 'chat_format.dart';
import 'chat_screen.dart' show chatClockProvider;

/// `typing` goes out at most this often while composing (T-MOB-40).
const chatTypingInterval = Duration(seconds: 3);

/// The counter shows from this many characters on.
const _counterFrom = chatMaxTextLength - 200;

/// Bottom bar of the chat (FR-CHAT-02, FR-VNOTE entry; T-MOB-40). Board: Chat.dc.html: a 56 dp
/// amber buzz button, a 56 dp text field "এখানে লিখুন…" and a 64 dp green mic button. Once
/// something is typed the mic button becomes the send button.
///
/// * Text over [chatMaxTextLength] characters cannot be sent: a counter and the plain message
///   "২০০০ অক্ষরের বেশি লেখা যাবে না" show instead.
/// * While typing it sends `typing` at most every [chatTypingInterval].
/// * The mic opens `/voice-note/:conversationId`; buzz opens `/buzz` (with the other person
///   chosen in a direct chat).
class Composer extends ConsumerStatefulWidget {
  const Composer({
    super.key,
    required this.conversationId,
    this.otherUserId,
  });

  final String conversationId;

  /// The other person of a direct conversation, preselected on the buzz screen.
  final String? otherUserId;

  @override
  ConsumerState<Composer> createState() => _ComposerState();
}

class _ComposerState extends ConsumerState<Composer> {
  final _text = TextEditingController();
  DateTime? _typingSentAt;
  bool _sending = false;

  @override
  void initState() {
    super.initState();
    _text.addListener(_onChanged);
  }

  @override
  void dispose() {
    _text.removeListener(_onChanged);
    _text.dispose();
    super.dispose();
  }

  void _onChanged() {
    setState(() {});
    if (_text.text.trim().isEmpty) return;
    final now = ref.read(chatClockProvider)();
    final last = _typingSentAt;
    if (last != null && now.difference(last) < chatTypingInterval) return;
    _typingSentAt = now;
    ref.read(chatTypingSenderProvider)(widget.conversationId);
  }

  Future<void> _send() async {
    final body = _text.text.trim();
    if (body.isEmpty || body.length > chatMaxTextLength || _sending) return;
    _sending = true;
    try {
      await ref.read(chatRepositoryProvider).sendText(
            widget.conversationId,
            body,
          );
      _text.clear();
      _typingSentAt = null;
    } finally {
      _sending = false;
    }
  }

  void _buzz() {
    final other = widget.otherUserId;
    unawaited(
      context.push(
        Routes.buzz,
        extra: BuzzArgs(recipientIds: other == null ? null : [other]),
      ),
    );
  }

  void _voiceNote() => unawaited(
        context.push(
          Routes.voiceNote.replaceFirst(
            ':conversationId',
            widget.conversationId,
          ),
        ),
      );

  void _videoMessage() => unawaited(
        context.push(
          Routes.videoMessage.replaceFirst(
            ':conversationId',
            widget.conversationId,
          ),
        ),
      );

  /// Long-press on the mic: the menu with "ভিডিও পাঠান" (T-MOB-67).
  Future<void> _micMenu() async {
    final l10n = context.l10n;
    final choice = await showModalBottomSheet<String>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              key: const ValueKey('composer-menu-video'),
              minVerticalPadding: 16,
              leading: const Icon(Icons.videocam_outlined, size: 32),
              title: Text(
                l10n.chat_video_menu,
                style: const TextStyle(fontSize: 22),
              ),
              onTap: () => Navigator.of(ctx).pop('video'),
            ),
          ],
        ),
      ),
    );
    if (choice == 'video' && mounted) _videoMessage();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final p = ChatPalette.of(context);
    final style = ref.watch(numeralStyleProvider);
    final length = _text.text.trim().length;
    final tooLong = length > chatMaxTextLength;
    final hasText = length > 0;
    final max = chatDigits('$chatMaxTextLength', style);

    return Container(
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 24),
      decoration: BoxDecoration(
        color: p.header,
        border: Border(top: BorderSide(color: p.border)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (length >= _counterFrom)
            Padding(
              padding: const EdgeInsets.fromLTRB(8, 0, 8, 6),
              child: Row(
                children: [
                  Expanded(
                    child: tooLong
                        ? Text(
                            l10n.chat_tooLong(max),
                            key: const ValueKey('composer-too-long'),
                            style: TextStyle(
                              fontSize: 15,
                              fontWeight: FontWeight.w600,
                              color: Theme.of(context).colorScheme.error,
                            ),
                          )
                        : const SizedBox.shrink(),
                  ),
                  Text(
                    chatDigits('$length/$chatMaxTextLength', style),
                    key: const ValueKey('composer-counter'),
                    style: TextStyle(
                      fontSize: 15,
                      color: tooLong
                          ? Theme.of(context).colorScheme.error
                          : p.muted,
                    ),
                  ),
                ],
              ),
            ),
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              _RoundButton(
                key: const ValueKey('composer-buzz'),
                size: 56,
                color: AppTokens.amber,
                iconColor: AppTokens.ink,
                icon: Icons.vibration,
                iconSize: 28,
                label: l10n.chat_buzz,
                onTap: _buzz,
              ),
              const SizedBox(width: 8),
              Expanded(child: _field(l10n.chat_composerHint, p, tooLong)),
              const SizedBox(width: 8),
              if (hasText)
                _RoundButton(
                  key: const ValueKey('composer-send'),
                  size: 64,
                  color: tooLong ? p.border : p.green,
                  iconColor: tooLong ? p.muted : p.onGreen,
                  icon: Icons.send,
                  iconSize: 30,
                  label: l10n.chat_send,
                  onTap: tooLong ? null : _send,
                )
              else
                _RoundButton(
                  key: const ValueKey('composer-mic'),
                  size: 64,
                  color: p.green,
                  iconColor: p.onGreen,
                  icon: Icons.mic_none,
                  iconSize: 30,
                  label: l10n.chat_recordVoice,
                  onTap: _voiceNote,
                  onLongPress: _micMenu,
                ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _field(String hint, ChatPalette p, bool tooLong) {
    final error = Theme.of(context).colorScheme.error;
    final idle = p.dark ? p.border : AppTokens.inputBorder;
    OutlineInputBorder border(Color c) => OutlineInputBorder(
          borderRadius: BorderRadius.circular(28),
          borderSide: BorderSide(color: c, width: 2),
        );
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 56),
      child: TextField(
        key: const ValueKey('composer-field'),
        controller: _text,
        minLines: 1,
        maxLines: 4,
        keyboardType: TextInputType.multiline,
        textCapitalization: TextCapitalization.sentences,
        style: TextStyle(fontSize: 18, color: p.ink),
        decoration: InputDecoration(
          hintText: hint,
          hintStyle: TextStyle(fontSize: 18, color: p.muted),
          filled: true,
          fillColor: p.bg,
          isDense: true,
          contentPadding:
              const EdgeInsets.symmetric(horizontal: 18, vertical: 15),
          enabledBorder: border(tooLong ? error : idle),
          focusedBorder: border(tooLong ? error : p.green),
          border: border(idle),
        ),
      ),
    );
  }
}

class _RoundButton extends StatelessWidget {
  const _RoundButton({
    super.key,
    required this.size,
    required this.color,
    required this.iconColor,
    required this.icon,
    required this.iconSize,
    required this.label,
    required this.onTap,
    this.onLongPress,
  });

  final double size;
  final Color color;
  final Color iconColor;
  final IconData icon;
  final double iconSize;
  final String label;
  final VoidCallback? onTap;
  final VoidCallback? onLongPress;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      enabled: onTap != null,
      label: label,
      excludeSemantics: true,
      onLongPress: onLongPress,
      child: Material(
        color: color,
        shape: const CircleBorder(),
        child: InkWell(
          customBorder: const CircleBorder(),
          onTap: onTap,
          onLongPress: onLongPress,
          child: SizedBox(
            width: size,
            height: size,
            child: Icon(icon, size: iconSize, color: iconColor),
          ),
        ),
      ),
    );
  }
}
