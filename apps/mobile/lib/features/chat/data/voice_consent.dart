import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../data/api/api_providers.dart';
import '../../../presentation/providers/providers.dart';

/// First-use notice of voice notes (FR-VNOTE-04): acceptance is kept in `Meta('voice_consent')`
/// and sent with the consent record (`POST /v1/me/consents {kind: 'voice_notes'}`).
abstract class VoiceConsent {
  Future<bool> accepted();
  Future<void> accept(String locale);
}

class LocalVoiceConsent implements VoiceConsent {
  LocalVoiceConsent({
    required Future<String?> Function(String key) read,
    required Future<void> Function(String key, String value) write,
    required Future<void> Function(String locale) post,
  })  : _read = read,
        _write = write,
        _post = post;

  static const metaKey = 'voice_consent';

  final Future<String?> Function(String key) _read;
  final Future<void> Function(String key, String value) _write;
  final Future<void> Function(String locale) _post;

  @override
  Future<bool> accepted() async => await _read(metaKey) != null;

  /// Stored first so the recording is never blocked by the network; when the server cannot
  /// be reached the acceptance stays local (the notice is not shown again).
  @override
  Future<void> accept(String locale) async {
    await _write(metaKey, DateTime.now().toUtc().toIso8601String());
    try {
      await _post(locale);
    } catch (_) {}
  }
}

class FakeVoiceConsent implements VoiceConsent {
  FakeVoiceConsent({this.isAccepted = false});

  bool isAccepted;
  final List<String> posted = [];

  @override
  Future<bool> accepted() async => isAccepted;

  @override
  Future<void> accept(String locale) async {
    isAccepted = true;
    posted.add(locale);
  }
}

final voiceConsentProvider = Provider<VoiceConsent>((ref) {
  final store = ref.watch(localStoreProvider);
  final api = ref.watch(privacyApiProvider);
  return LocalVoiceConsent(
    read: store.getMeta,
    write: store.setMeta,
    post: api.acceptVoiceConsent,
  );
});
