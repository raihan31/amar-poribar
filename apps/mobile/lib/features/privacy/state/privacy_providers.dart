import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../domain/models/role.dart';
import '../../family/state/family_providers.dart';
import '../../settings/data/profile_repository.dart';

/// I own a family that has other people: erasure is blocked until I hand over (FR-AUTH-05).
/// Tests override it.
final ownerBlockProvider = FutureProvider<bool>((ref) async {
  final role = await ref.watch(currentRoleFutureProvider.future);
  if (role != FamilyRole.owner) return false;
  final members = await ref.watch(membersProvider.future);
  return members.length > 1;
});

/// My phone number, for the "last 3 digits" check. Tests override it.
final myPhoneProvider = FutureProvider<String>(
  (ref) async => (await ref.watch(profileRepositoryProvider).load()).user.phone,
);

/// Opens a download link in the external browser. Tests override it.
final externalLinkLauncherProvider = Provider<Future<bool> Function(Uri url)>(
  (ref) => (url) => launchUrl(url, mode: LaunchMode.externalApplication),
);

/// How often the export status is asked for.
final exportPollIntervalProvider =
    Provider<Duration>((_) => const Duration(seconds: 2));
