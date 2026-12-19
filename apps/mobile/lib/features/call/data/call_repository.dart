/// Starting and receiving calls from the app's entry points (T-MOB-70, FR-VIDEO-01, -07, -08).
///
/// Every entry point (chat, member rows, the কথা tab, a buzz reply, Home) calls
/// [CallEntryRepository.start] and then opens `/call/:id`. The real repository builds a
/// [CallSession] over the realtime socket (frames `call.invite`, `call.accepted`, `call.rejected`,
/// `call.cancel`, `call.end` of T-COMM-17) and publishes it through [callSessionProvider].
/// Only one call is active at a time: a second start, or a second invite, is refused as busy.
library;

import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/permissions/permission_gate.dart';
import '../../../core/rtc/call_engine.dart';
import '../../../core/rtc/call_session.dart';
import '../../../core/rtc/ice_provider.dart';
import '../../../core/rtc/signaling.dart';
import '../../family/state/family_providers.dart';
import '../state/call_providers.dart';

/// Another call is already on this phone.
class CallBusyException implements Exception {
  const CallBusyException();
  @override
  String toString() => 'CallBusyException';
}

/// The call could not be started at all (no family, no connection state).
class CallStartException implements Exception {
  const CallStartException([this.cause]);
  final Object? cause;
  @override
  String toString() => 'CallStartException($cause)';
}

abstract interface class CallEntryRepository {
  /// Starts a 1:1 call with [userId] and returns the call id to open at `/call/:id`.
  /// Throws [CallBusyException] when a call is already active, [CallStartException] otherwise.
  /// [context] is used for the permission explainers (microphone, camera).
  Future<String> start(
    String userId, {
    bool video = true,
    BuildContext Function()? context,
  });

  /// An incoming `call.invite`. Returns the call id to open, or null when this phone is already
  /// in a call: the invite is then answered with a rejection (the server reports `busy`).
  Future<String?> handleInvite(
    CallInvite invite, {
    BuildContext Function()? context,
  });
}

bool _active(CallSession? s) =>
    s != null &&
    s.state.phase != CallPhase.idle &&
    s.state.phase != CallPhase.ended;

class SessionCallEntryRepository implements CallEntryRepository {
  SessionCallEntryRepository(this._ref);
  final Ref _ref;

  CallSession _newSession(String selfId, MediaAccess media) => CallSession(
        selfId: selfId,
        signaling: _ref.read(signalingProvider),
        ice: _ref.read(iceProviderProvider),
        engineFactory: WebRtcCallEngine.new,
        media: media,
      );

  @override
  Future<String> start(
    String userId, {
    bool video = true,
    BuildContext Function()? context,
  }) async {
    if (_active(_ref.read(callSessionProvider))) {
      throw const CallBusyException();
    }
    final String familyId;
    final String me;
    try {
      familyId = (await _ref.read(currentFamilyProvider.future)).id;
      me = await _ref.read(myUserIdProvider.future);
    } catch (e) {
      throw CallStartException(e);
    }
    if (_active(_ref.read(callSessionProvider))) {
      throw const CallBusyException();
    }
    final media = context == null
        ? ({required bool wantVideo}) async => (mic: false, camera: false)
        : mediaAccessFromGate(_ref.read(permissionGateProvider), context);
    final session = _newSession(me, media);
    _ref.read(callSessionProvider.notifier).state = session;
    // The call id is set synchronously by start(); the rest (permissions, ICE, invite) runs on.
    unawaited(
      session
          .start(familyId: familyId, to: [userId], video: video)
          .catchError((Object _) {}),
    );
    final id = session.state.callId;
    if (id == null) throw const CallStartException();
    return id;
  }

  @override
  Future<String?> handleInvite(
    CallInvite invite, {
    BuildContext Function()? context,
  }) async {
    if (_active(_ref.read(callSessionProvider))) {
      unawaited(
        _ref
            .read(signalingProvider)
            .reject(invite.callId)
            .catchError((Object _) {}),
      );
      return null;
    }
    final me = await _ref.read(myUserIdProvider.future);
    // Permissions are asked on accept (explainer first), on top of the incoming screen.
    final session = _newSession(
      me,
      context == null
          ? ({required bool wantVideo}) async => (mic: false, camera: false)
          : mediaAccessFromGate(_ref.read(permissionGateProvider), context),
    );
    _ref.read(callSessionProvider.notifier).state = session;
    session.ring(invite);
    return invite.callId;
  }
}

/// Test double: records the users called and the invites seen.
class FakeCallEntryRepository implements CallEntryRepository {
  FakeCallEntryRepository({this.busy = false, this.fail = false});

  final started = <String>[];
  final videos = <bool>[];
  final invites = <String>[];
  bool busy;
  bool fail;
  var _n = 0;

  @override
  Future<String> start(
    String userId, {
    bool video = true,
    BuildContext Function()? context,
  }) async {
    if (busy) throw const CallBusyException();
    if (fail) throw const CallStartException();
    started.add(userId);
    videos.add(video);
    return 'call-${++_n}';
  }

  @override
  Future<String?> handleInvite(
    CallInvite invite, {
    BuildContext Function()? context,
  }) async {
    if (busy || started.isNotEmpty) return null;
    invites.add(invite.callId);
    return invite.callId;
  }
}

final callRepositoryProvider = Provider<CallEntryRepository>(
  SessionCallEntryRepository.new,
);
