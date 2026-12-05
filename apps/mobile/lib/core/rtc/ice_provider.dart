/// STUN/TURN servers for calls (FR-VIDEO-03, SRS §8.4 step 3).
library;

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../data/api/api_providers.dart' show commsApiProvider;
import '../../domain/models/api/comms.dart';

/// No usable ICE credentials: the call fails instead of falling back to public STUN.
class IceUnavailable implements Exception {
  const IceUnavailable([this.reason = 'unavailable']);
  final String reason;
  @override
  String toString() => 'IceUnavailable($reason)';
}

/// Fetches `GET /v1/rtc/ice` → `{iceServers:[{urls, username?, credential?}], ttlSeconds}` and
/// keeps the answer until 5 minutes before it expires.
///
/// Fails closed: a failed request, an empty list, or no TURN server with a username and
/// credential throws [IceUnavailable]. There is never a public STUN fallback.
class IceProvider {
  IceProvider({
    required Future<IceServers> Function() fetch,
    DateTime Function()? clock,
  })  : _fetch = fetch,
        _clock = clock ?? DateTime.now;

  final Future<IceServers> Function() _fetch;
  final DateTime Function() _clock;

  /// Credentials are refreshed this long before they expire.
  static const refreshBefore = Duration(minutes: 5);

  List<IceServer>? _cached;
  DateTime? _validUntil;
  Future<List<IceServer>>? _inFlight;

  /// The servers for a new call.
  Future<List<IceServer>> servers() {
    final cached = _cached;
    final until = _validUntil;
    if (cached != null && until != null && _clock().isBefore(until)) {
      return Future.value(cached);
    }
    return _inFlight ??= _load().whenComplete(() => _inFlight = null);
  }

  /// Drops the cache (e.g. after TURN refused the credentials).
  void invalidate() {
    _cached = null;
    _validUntil = null;
  }

  Future<List<IceServer>> _load() async {
    final fetchedAt = _clock();
    final IceServers res;
    try {
      res = await _fetch();
    } catch (_) {
      invalidate();
      throw const IceUnavailable('request_failed');
    }
    final servers = [
      for (final s in res.iceServers)
        if (s.urls.any(_validUrl))
          IceServer(
            urls: [
              for (final u in s.urls)
                if (_validUrl(u)) u,
            ],
            username: s.username,
            credential: s.credential,
          ),
    ];
    final hasTurn = servers.any(
      (s) =>
          s.urls.any((u) => u.startsWith('turn:') || u.startsWith('turns:')) &&
          (s.username?.isNotEmpty ?? false) &&
          (s.credential?.isNotEmpty ?? false),
    );
    if (!hasTurn) {
      invalidate();
      throw const IceUnavailable('no_credentials');
    }
    _cached = List.unmodifiable(servers);
    _validUntil = fetchedAt
        .add(Duration(seconds: res.ttlSeconds))
        .subtract(refreshBefore);
    return _cached!;
  }

  static bool _validUrl(String u) =>
      u.startsWith('stun:') || u.startsWith('turn:') || u.startsWith('turns:');
}

final iceProviderProvider = Provider<IceProvider>(
  (ref) => IceProvider(fetch: () => ref.read(commsApiProvider).iceServers()),
);
