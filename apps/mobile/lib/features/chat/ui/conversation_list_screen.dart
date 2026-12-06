import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../app/redirects.dart' show Routes;
import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/theme/tokens.dart';
import '../../family/state/family_providers.dart';
import '../state/chat_providers.dart';
import '../widgets/chat_palette.dart';
import '../widgets/conversation_row.dart';
import 'chat_screen.dart' show chatClockProvider;

/// Where the "ভিডিও" button goes: the call picker (the same route Home uses, T-MOB-70).
const callPickerLocation = '/call/new';

/// F1, the কথা tab (FR-CHAT-04, FR-NAV-01). Route `/talk`, tab 1. Board: ChatList.dc.html.
///
/// Two big buttons on top ("কম্পন" → `/buzz`, "ভিডিও" → the call picker), then the family's
/// conversations, newest activity first. Each row opens `/talk/:conversationId`. The unread
/// badges come from the same repository as the tab badge (`totalUnreadProvider`), so they agree.
class ConversationListScreen extends ConsumerWidget {
  const ConversationListScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final p = ChatPalette.of(context);
    final style = ref.watch(numeralStyleProvider);
    final now = ref.watch(chatClockProvider)();
    final me = ref.watch(myUserIdProvider).valueOrNull;
    final members = ref.watch(membersProvider).valueOrNull ?? const [];
    final loaded = ref.watch(conversationsProvider).valueOrNull;
    final conversations = loaded == null
        ? null
        : ([...loaded]
          ..sort((a, b) => (b.lastAt ?? '').compareTo(a.lastAt ?? '')));

    final Widget body;
    if (conversations == null) {
      body = const SizedBox.shrink();
    } else if (conversations.isEmpty) {
      body = _Empty(onBuzz: () => context.push(Routes.buzz));
    } else {
      body = ListView.separated(
        key: const Key('conversation-list'),
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 20),
        itemCount: conversations.length,
        separatorBuilder: (_, __) => const SizedBox(height: 8),
        itemBuilder: (context, i) {
          final c = conversations[i];
          return ConversationRow(
            key: ValueKey('conversation-${c.id}'),
            conversation: c,
            time: conversationTime(l10n, c.lastAt, now, style),
            members: members,
            me: me,
            style: style,
            onTap: () => context.push('/talk/${Uri.encodeComponent(c.id)}'),
          );
        },
      );
    }

    return Scaffold(
      backgroundColor: p.bg,
      body: SafeArea(
        bottom: false,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 24, 20, 0),
              child: Semantics(
                header: true,
                child: Text(
                  l10n.chat_list_title,
                  style: TextStyle(
                    fontSize: 28,
                    fontWeight: FontWeight.w700,
                    color: p.green,
                  ),
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 10, 20, 0),
              child: Row(
                children: [
                  Expanded(
                    child: _BigButton(
                      key: const Key('chat-list-buzz'),
                      label: l10n.chat_list_buzz,
                      icon: Icons.vibration,
                      bg: AppTokens.amber,
                      fg: AppTokens.ink,
                      onTap: () => context.push(Routes.buzz),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: _BigButton(
                      key: const Key('chat-list-video'),
                      label: l10n.chat_list_video,
                      icon: Icons.videocam_outlined,
                      bg: p.green,
                      fg: p.onGreen,
                      onTap: () => context.push(callPickerLocation),
                    ),
                  ),
                ],
              ),
            ),
            Expanded(child: body),
          ],
        ),
      ),
    );
  }
}

/// 64 dp pill with a 28 dp icon and an 18 bold label.
class _BigButton extends StatelessWidget {
  const _BigButton({
    super.key,
    required this.label,
    required this.icon,
    required this.bg,
    required this.fg,
    required this.onTap,
  });

  final String label;
  final IconData icon;
  final Color bg;
  final Color fg;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: label,
      excludeSemantics: true,
      child: Material(
        color: bg,
        shape: const StadiumBorder(),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: SizedBox(
            height: 64,
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Icon(icon, size: 28, color: fg),
                const SizedBox(width: 8),
                Flexible(
                  child: Text(
                    label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w700,
                      color: fg,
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

/// "এখনও কোনো কথা হয়নি" and a "কম্পন দিন" button.
class _Empty extends StatelessWidget {
  const _Empty({required this.onBuzz});

  final VoidCallback onBuzz;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final p = ChatPalette.of(context);
    return Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.chat_bubble_outline, size: 64, color: p.muted),
            const SizedBox(height: 12),
            Text(
              l10n.chat_list_empty,
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: 20,
                fontWeight: FontWeight.w600,
                color: p.ink,
              ),
            ),
            const SizedBox(height: 20),
            SizedBox(
              width: double.infinity,
              child: _BigButton(
                key: const Key('chat-list-empty-buzz'),
                label: l10n.chat_list_emptyAction,
                icon: Icons.vibration,
                bg: AppTokens.amber,
                fg: AppTokens.ink,
                onTap: onBuzz,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
