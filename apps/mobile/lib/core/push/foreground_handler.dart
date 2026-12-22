import '../vibration/vibration_engine.dart';
import 'background_handler.dart' show pushId, pushSaysQuiet, pushType;
import 'push_service.dart';
import 'push_store.dart';

/// A buzz that reaches the open app, by push or by the realtime `nudge` frame (T-MOB-42,
/// FR-NUDGE-08): the platform vibrator plays the pattern directly (no notification) and the app
/// opens the incoming card `/buzz/incoming/:id`. Quiet hours keep the phone still but the card
/// still opens. Each buzz is handled once, shared with the background handler through
/// [PushIdLedger].
class ForegroundNudgeHandler {
  ForegroundNudgeHandler({
    required this.vibration,
    required this.go,
    required this.ledger,
    required this.quietNow,
  });

  final VibrationEngine vibration;
  final void Function(String location) go;
  final PushIdLedger ledger;

  /// The user's own quiet hours apply right now.
  final bool Function() quietNow;

  /// A foreground push. Returns true when it was a new buzz and was handled.
  Future<bool> onPush(PushMessage m) {
    if (pushType(m) != 'nudge') return Future.value(false);
    final id = pushId(m);
    if (id == null) return Future.value(false);
    return onBuzz(
      nudgeId: id,
      intensity: m.data['intensity'],
      quiet: pushSaysQuiet(m),
    );
  }

  /// A buzz from the realtime `nudge` frame ([intensity] is the wire value; [quiet] is the
  /// server's view of the recipient's quiet hours).
  Future<bool> onBuzz({
    required String nudgeId,
    String? intensity,
    bool quiet = false,
  }) async {
    if (!await ledger.claim(nudgeId)) return false;
    if (!quiet && !quietNow()) {
      await vibration.play(Intensity.fromWire(intensity));
    }
    go('/buzz/incoming/$nudgeId');
    return true;
  }
}

/// The app path for a local notification payload: `amarporibar://buzz/<id>` opens the incoming
/// card, other `amarporibar://` links map to their path, app paths are kept.
String? routeForPayload(String? payload) {
  if (payload == null || payload.isEmpty) return null;
  if (payload.startsWith('/')) return payload;
  final uri = Uri.tryParse(payload);
  if (uri == null || uri.scheme != 'amarporibar' || uri.host.isEmpty) {
    return null;
  }
  if (uri.host == 'buzz' && uri.pathSegments.length == 1) {
    return '/buzz/incoming/${uri.pathSegments.single}';
  }
  return '/${uri.host}${uri.path}';
}
