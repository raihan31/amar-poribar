import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../core/push/background_handler.dart' show notificationIdFor;
import '../../../core/system/system_channel.dart';
import '../../../presentation/providers/providers.dart';
import 'buzz_providers.dart';

/// The received buzz shown on screen 6.
final incomingNudgeProvider = FutureProvider.family<IncomingNudge?, String>(
  (ref, nudgeId) => ref.watch(nudgeRepositoryProvider).incoming(nudgeId),
);

/// Removes the status-bar notification of a buzz once its card is open. Tests override it.
final buzzNotificationCancelProvider =
    Provider<Future<void> Function(String nudgeId)>((ref) {
  return (nudgeId) async {
    try {
      await FlutterLocalNotificationsPlugin().cancel(
        notificationIdFor(nudgeId),
      );
    } catch (_) {
      // No plugin (tests, desktop): nothing to cancel.
    }
  };
});

/// The sender's phone number when this phone knows it (the member cache keeps only the last
/// three digits, so by default it does not). Tests and later tasks override it.
final memberPhoneProvider = FutureProvider.family<String?, String>(
  (ref, userId) async => null,
);

/// Starts a 1:1 video call with a member (T-MOB-69). Null until video calls are wired in, then
/// "ফোন করি" falls back to the phone dialer or the chat. Returns false when no call started.
final videoCallStarterProvider =
    Provider<Future<bool> Function(String userId)?>((ref) => null);

/// Opens the phone dialer (`tel:`). Tests override it.
final dialerProvider = Provider<Future<void> Function(String number)>(
  (ref) => (number) async {
    await launchUrl(Uri(scheme: 'tel', path: number));
  },
);

/// `Meta` keys of the full-screen permission guide.
const fsiGuideShownKey = 'fsi_guide_shown';
const fsiGuidePendingKey = 'fsi_guide_pending';

/// The "allow full-screen buzzes" guide (FR-NUDGE-08 fallback, FR-VIDEO-04): shown once from
/// Home after the first buzz arrived while Android 14+ withholds the permission, and always in
/// Settings while it is withheld. The fallback heads-up notification keeps working either way.
class FullScreenGuide {
  FullScreenGuide(this._ref);
  final Ref _ref;

  /// A buzz was received: remember to show the guide, unless it was shown already.
  Future<void> noteReceived() async {
    final store = _ref.read(localStoreProvider);
    if (await _ref.read(systemChannelProvider).canUseFullScreenIntent()) return;
    if (await store.getMeta(fsiGuideShownKey) != null) return;
    await store.setMeta(fsiGuidePendingKey, '1');
    _ref.invalidate(homeGuideVisibleProvider);
  }

  /// "অনুমতি দিন": open the system page and never show the Home banner again.
  Future<void> allow() async {
    await _ref.read(localStoreProvider).setMeta(fsiGuideShownKey, '1');
    _ref.invalidate(homeGuideVisibleProvider);
    await _ref.read(systemChannelProvider).openFullScreenIntentSettings();
  }
}

final fullScreenGuideProvider = Provider<FullScreenGuide>(FullScreenGuide.new);

/// Home shows the guide strip: permission withheld, a buzz arrived, not shown before.
final homeGuideVisibleProvider = FutureProvider<bool>((ref) async {
  final store = ref.watch(localStoreProvider);
  if (await store.getMeta(fsiGuideShownKey) != null) return false;
  if (await store.getMeta(fsiGuidePendingKey) != '1') return false;
  return !await ref.watch(systemChannelProvider).canUseFullScreenIntent();
});

/// Settings shows the guide row whenever the permission is withheld.
final settingsGuideVisibleProvider = FutureProvider<bool>(
  (ref) async =>
      !await ref.watch(systemChannelProvider).canUseFullScreenIntent(),
);
