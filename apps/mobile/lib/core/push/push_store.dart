import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Small string values shared between the app and the FCM background isolate (T-MOB-42). The
/// background isolate cannot open Drift or the encrypted store, so the few values it needs are
/// mirrored here. Never holds tokens or personal data.
abstract class KeyValueStore {
  Future<String?> getString(String key);
  Future<void> setString(String key, String value);
}

/// [KeyValueStore] on `SharedPreferencesAsync`, which reads the platform each time (no cache),
/// so values written by one isolate are seen by the other.
class SharedPrefsKeyValueStore implements KeyValueStore {
  SharedPrefsKeyValueStore([this._platformPreferences]);

  final SharedPreferencesAsync? _platformPreferences;
  late final _prefs = _platformPreferences ?? SharedPreferencesAsync();

  @override
  Future<String?> getString(String key) => _prefs.getString(key);

  @override
  Future<void> setString(String key, String value) =>
      _prefs.setString(key, value);
}

/// In memory (tests).
class MemoryKeyValueStore implements KeyValueStore {
  MemoryKeyValueStore([Map<String, String>? values]) : values = values ?? {};

  final Map<String, String> values;

  @override
  Future<String?> getString(String key) async => values[key];

  @override
  Future<void> setString(String key, String value) async => values[key] = value;
}

/// Keys of the mirrored values.
class PushStoreKeys {
  PushStoreKeys._();

  /// `{"start":"22:00","end":"06:00","enabled":true,"locale":"bn"}`, written by
  /// `PreferencesController`.
  static const quietPrefs = 'quiet_prefs';

  /// JSON list of the last [PushIdLedger.capacity] push / buzz ids already handled.
  static const handledIds = 'push_handled_ids';
}

/// Remembers which pushes were already handled, so one buzz never vibrates twice: FCM may
/// redeliver, and the same buzz can reach the app by push and over the socket (foreground vs
/// background dedupe). Keeps the last [capacity] ids.
class PushIdLedger {
  PushIdLedger(this._store, {this.capacity = 50});

  final KeyValueStore _store;
  final int capacity;

  Future<List<String>> _read() async {
    try {
      final raw = await _store.getString(PushStoreKeys.handledIds);
      if (raw == null) return [];
      final list = jsonDecode(raw);
      return list is List ? [for (final x in list) '$x'] : [];
    } catch (_) {
      return [];
    }
  }

  Future<bool> contains(String id) async => (await _read()).contains(id);

  /// Marks [id] handled. False when it already was (the caller then does nothing). Calls on one
  /// ledger run one after another, so two near-simultaneous copies cannot both win.
  Future<bool> claim(String id) {
    final next = _queue.then((_) => _claim(id));
    _queue = next.then((_) {}, onError: (Object _) {});
    return next;
  }

  Future<void> _queue = Future.value();

  Future<bool> _claim(String id) async {
    final ids = await _read();
    if (ids.contains(id)) return false;
    ids.add(id);
    final keep =
        ids.length > capacity ? ids.sublist(ids.length - capacity) : ids;
    try {
      await _store.setString(PushStoreKeys.handledIds, jsonEncode(keep));
    } catch (_) {}
    return true;
  }
}

/// The store the app shares with the background isolate; tests override it with
/// [MemoryKeyValueStore].
final pushKeyValueStoreProvider =
    Provider<KeyValueStore>((ref) => SharedPrefsKeyValueStore());

final pushIdLedgerProvider = Provider<PushIdLedger>(
  (ref) => PushIdLedger(ref.watch(pushKeyValueStoreProvider)),
);
