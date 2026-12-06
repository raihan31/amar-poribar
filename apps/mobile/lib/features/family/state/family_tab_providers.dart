import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:share_plus/share_plus.dart';

import '../../../data/api/api_providers.dart';
import '../data/member_admin_repository.dart';
import 'family_providers.dart';

/// The real repository; tests override it with `FakeMemberAdminRepository`.
final memberAdminRepositoryProvider = Provider<MemberAdminRepository>(
  (ref) => ApiMemberAdminRepository(ref.watch(familyApiProvider)),
);

/// Pending invites of the current family; only Owner/Admin can see them (others get none).
final pendingInvitesProvider = FutureProvider<List<PendingInvite>>((ref) async {
  final role = ref.watch(currentRoleProvider);
  if (!role.canManageMembers) return const [];
  final family = await ref.watch(currentFamilyProvider.future);
  try {
    return await ref
        .watch(memberAdminRepositoryProvider)
        .pendingInvites(family.id);
  } catch (_) {
    return const []; // offline: the list still shows the members
  }
});

/// Opens the system share sheet with [text]. Tests override it to record the text.
final shareTextProvider = Provider<Future<void> Function(String text)>(
  (ref) => (text) async {
    await SharePlus.instance.share(ShareParams(text: text));
  },
);
