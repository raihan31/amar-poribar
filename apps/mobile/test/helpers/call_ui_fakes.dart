/// Call screen fixtures (T-MOB-69): a member list with a "রিয়াদ" caller and sessions whose
/// state is set by hand.
library;

import 'dart:async';

import 'package:amar_poribar/core/rtc/call_engine.dart';
import 'package:amar_poribar/core/rtc/call_session.dart';
import 'package:amar_poribar/core/rtc/ice_provider.dart';
import 'package:amar_poribar/core/rtc/signaling.dart';
import 'package:amar_poribar/data/realtime/frames.dart';
import 'package:amar_poribar/domain/models/api/me.dart';
import 'package:amar_poribar/domain/models/member.dart';
import 'package:amar_poribar/domain/models/role.dart';
import 'package:amar_poribar/features/family/data/family_repository.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';

import 'fake_call_engine.dart';

class CallFamily implements FamilyRepository {
  @override
  Stream<List<Member>> watchMembers(String familyId) async* {
    yield const [
      Member(
        userId: 'u-tanvir',
        name: 'তানভীর',
        role: FamilyRole.member,
        place: 'রিয়াদ',
      ),
      Member(
        userId: 'u-ammu',
        name: 'আম্মু',
        role: FamilyRole.owner,
        avatarIndex: 1,
      ),
      Member(
        userId: 'u-dadi',
        name: 'দাদি',
        role: FamilyRole.member,
        avatarIndex: 2,
      ),
    ];
  }

  @override
  Future<FamilyInfo> current() async =>
      const FamilyInfo('f-rahim', 'রহিম পরিবার', 'member');

  @override
  Future<void> refresh(String familyId) async {}
}

final callFamilyOverride =
    familyRepositoryProvider.overrideWithValue(CallFamily());

/// A real [CallSession] over a silent socket. [sent] collects outgoing frames; [sendError]
/// makes every send fail (e.g. `RealtimeError('busy')`).
class SessionRig {
  SessionRig({Object? sendError}) {
    signaling = Signaling(
      events: events.stream,
      send: (f) async {
        if (sendError != null) throw sendError;
        sent.add(f);
      },
    );
    session = CallSession(
      selfId: 'u-me',
      signaling: signaling,
      ice: IceProvider(fetch: () async => FakeTurnServer().issue('u-me')),
      engineFactory: FakeCallEngine.new,
      media: ({required bool wantVideo}) async => (mic: true, camera: true),
    );
  }

  final events = StreamController<RealtimeEvent>.broadcast();
  final sent = <Object>[];
  late final Signaling signaling;
  late final CallSession session;
}

/// A session whose state, engines and quality are set by hand.
class StubSession extends CallSession {
  StubSession(this._state)
      : super(
          selfId: 'u-me',
          signaling: Signaling(
            events: const Stream.empty(),
            send: (_) async {},
          ),
          ice: IceProvider(fetch: () async => FakeTurnServer().issue('u-me')),
          engineFactory: FakeCallEngine.new,
          media: ({required bool wantVideo}) async => (mic: true, camera: true),
        );

  CallSessionState _state;
  final _ctl = StreamController<CallSessionState>.broadcast();
  final _quality = StreamController<CallQuality>.broadcast();
  final fake = FakeCallEngine();
  bool micEnabled = true;
  int hangUps = 0;

  @override
  CallSessionState get state => _state;

  @override
  Stream<CallSessionState> get states => _ctl.stream;

  @override
  Map<String, CallEngine> get engines => {'u-tanvir': fake};

  @override
  Stream<CallQuality> get quality => _quality.stream;

  void emitQuality(CallQuality q) => _quality.add(q);

  void set(CallSessionState s) {
    _state = s;
    _ctl.add(s);
  }

  @override
  Future<void> setMicEnabled(bool on) async => micEnabled = on;

  @override
  Future<void> hangUp() async => hangUps++;
}
