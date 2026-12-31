import '../../domain/models/api/engage.dart';
import 'api_transport.dart';

class PrivacyApi {
  final ApiTransport _t;
  PrivacyApi(this._t);

  Future<Map<String, dynamic>> policy({String locale = 'bn'}) async =>
      await _t.send('GET', '/v1/policy?locale=$locale') as Map<String, dynamic>;

  /// Records acceptance of the privacy policy [version] (FR-AUTH-10).
  Future<void> acceptConsent(String version, String locale) async {
    await _t.send(
      'POST',
      '/v1/me/consents',
      body: {'kind': 'privacy_policy', 'version': version, 'locale': locale},
    );
  }

  /// Records the first-use voice note notice (FR-VNOTE-04).
  Future<void> acceptVoiceConsent(String locale) async {
    await _t.send(
      'POST',
      '/v1/me/consents',
      body: {'kind': 'voice_notes', 'locale': locale},
    );
  }

  Future<PrivacyRequest> requestExport() async => PrivacyRequest.fromJson(
        await _t.send('POST', '/v1/me/export') as Map<String, dynamic>,
      );

  Future<PrivacyRequest> exportStatus(String id) async =>
      PrivacyRequest.fromJson(
        await _t.send('GET', '/v1/me/export/$id') as Map<String, dynamic>,
      );

  /// [confirmLast3] is the last three digits of my phone (T-MOB-64).
  Future<PrivacyRequest> requestErasure({String? confirmLast3}) async =>
      PrivacyRequest.fromJson(
        await _t.send(
          'POST',
          '/v1/me/erasure',
          body: confirmLast3 == null ? null : {'confirmLast3': confirmLast3},
        ) as Map<String, dynamic>,
      );

  Future<void> cancelErasure() async {
    await _t.send('DELETE', '/v1/me/erasure');
  }
}
