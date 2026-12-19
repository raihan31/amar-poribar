import 'package:amar_poribar/data/api/api_client.dart';

/// Stands in for apps/api's sync endpoint: records the rows it receives and can be switched offline
/// or made to answer 401.
class FakeSyncApi extends ApiClient {
  FakeSyncApi() : super(baseUrl: 'http://fake');
  bool offline = false;
  bool unauthorized = false;
  int calls = 0;
  final received = <String>[];

  @override
  Future<List<FamilyInfo>> families() async => const [];

  @override
  Future<SyncResponse> sync(
    String familyId,
    String nodeId,
    String? cursor,
    List<Map<String, dynamic>> changes,
  ) async {
    if (unauthorized) throw ApiException(401, 'expired');
    if (offline) throw ApiException(0, 'offline');
    calls++;
    received.addAll([for (final c in changes) c['id'] as String]);
    return SyncResponse(
      cursor ?? '0',
      false,
      changes.length,
      const [],
      const [],
    );
  }
}
