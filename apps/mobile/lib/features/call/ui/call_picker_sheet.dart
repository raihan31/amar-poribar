import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../domain/models/member.dart';
import '../../../ui/member_avatar.dart';
import '../../family/state/family_providers.dart';
import '../data/call_repository.dart';

/// Starts a call with [userId] and opens screen 5 (`/call/:id`): the one path every entry point
/// takes (chat, member rows, the কথা tab, a buzz reply, Home, a missed-call item).
/// Returns false when no call started (busy or failed); the user is told in Bangla unless
/// [quiet] (the buzz reply falls back to the dialer or the chat).
Future<bool> startCallAndOpen(
  BuildContext context,
  WidgetRef ref,
  String userId, {
  bool quiet = false,
}) async {
  final l10n = context.l10n;
  final messenger = ScaffoldMessenger.maybeOf(context);
  final router = GoRouter.maybeOf(context);
  final String id;
  try {
    id = await ref
        .read(callRepositoryProvider)
        .start(userId, context: () => context);
  } on CallBusyException {
    if (!quiet) {
      messenger?.showSnackBar(SnackBar(content: Text(l10n.call_busyNow)));
    }
    return false;
  } catch (_) {
    if (!quiet) {
      messenger?.showSnackBar(SnackBar(content: Text(l10n.call_startFailed)));
    }
    return false;
  }
  if (router != null) unawaited(router.push('/call/$id'));
  return true;
}

/// Home's "ভিডিও" tile and a group chat's video button: choose a member, then call.
Future<void> showCallPicker(BuildContext context, WidgetRef ref) async {
  final picked = await showModalBottomSheet<String>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (_) => const CallPickerSheet(),
  );
  if (picked == null || !context.mounted) return;
  await startCallAndOpen(context, ref, picked);
}

/// Lists the family members (not me); pops with the chosen user id.
class CallPickerSheet extends ConsumerWidget {
  const CallPickerSheet({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final me = ref.watch(myUserIdProvider).valueOrNull;
    final members = (ref.watch(membersProvider).valueOrNull ?? const <Member>[])
        .where((m) => m.userId != me)
        .toList();
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              l10n.call_pickerTitle,
              style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 12),
            if (members.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 16),
                child: Text(
                  l10n.call_pickerEmpty,
                  style: const TextStyle(fontSize: 18),
                ),
              ),
            for (final m in members)
              InkWell(
                key: Key('call-pick-${m.userId}'),
                borderRadius: BorderRadius.circular(16),
                onTap: () => Navigator.of(context).pop(m.userId),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: 64),
                  child: Row(
                    children: [
                      MemberAvatar(m: m, size: 48),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Text(
                          m.name,
                          style: const TextStyle(
                            fontSize: 20,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                      const Icon(Icons.videocam_outlined, size: 28),
                    ],
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
