import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../data/api/api_providers.dart';
import '../../../presentation/providers/providers.dart';

/// Where an export request is (FR-PRIV-03).
enum ExportPhase {
  pending,
  ready,
  failed;

  static ExportPhase fromWire(String? s) => switch (s) {
        'ready' || 'done' || 'completed' => ready,
        'failed' || 'error' => failed,
        _ => pending,
      };
}

class ExportJob {
  const ExportJob({required this.id, required this.phase, this.url});
  final String id;
  final ExportPhase phase;

  /// The download link, present once [phase] is [ExportPhase.ready].
  final String? url;
}

/// `{status:'scheduled', dueAt}` of `POST /me/erasure` (FR-PRIV-04).
class ErasureRequest {
  const ErasureRequest({required this.dueAt});
  final DateTime dueAt;
}

/// Download and erase my data (F7). The real one calls `/v1/me/export` and `/v1/me/erasure`;
/// tests use `FakePrivacyRepository`.
abstract class PrivacyRepository {
  /// `POST /me/export`.
  Future<ExportJob> requestExport();

  /// `GET /me/export/:id` (status and link).
  Future<ExportJob> exportStatus(String id);

  /// `POST /me/erasure {confirmLast3}`. Remembers the due date for the banner.
  Future<ErasureRequest> scheduleErasure(String confirmLast3);

  /// `DELETE /me/erasure`.
  Future<void> cancelErasure();

  /// The erasure still waiting, kept on the phone so the banner shows after the next login.
  Future<ErasureRequest?> pendingErasure();
}

const erasureDueMetaKey = 'erasure_due';

class ApiPrivacyRepository implements PrivacyRepository {
  ApiPrivacyRepository(this._ref);
  final Ref _ref;

  @override
  Future<ExportJob> requestExport() async {
    final r = await _ref.read(privacyApiProvider).requestExport();
    return ExportJob(
      id: r.id,
      phase: ExportPhase.fromWire(r.status),
      url: r.url,
    );
  }

  @override
  Future<ExportJob> exportStatus(String id) async {
    final r = await _ref.read(privacyApiProvider).exportStatus(id);
    return ExportJob(
      id: r.id,
      phase: ExportPhase.fromWire(r.status),
      url: r.url,
    );
  }

  @override
  Future<ErasureRequest> scheduleErasure(String confirmLast3) async {
    final r = await _ref
        .read(privacyApiProvider)
        .requestErasure(confirmLast3: confirmLast3);
    final due = DateTime.tryParse(r.dueAt ?? '') ??
        DateTime.now().add(const Duration(days: 30));
    await _ref
        .read(localStoreProvider)
        .setMeta(erasureDueMetaKey, due.toIso8601String());
    return ErasureRequest(dueAt: due);
  }

  @override
  Future<void> cancelErasure() async {
    await _ref.read(privacyApiProvider).cancelErasure();
    await _ref.read(localStoreProvider).setMeta(erasureDueMetaKey, '');
  }

  @override
  Future<ErasureRequest?> pendingErasure() async {
    final raw = await _ref.read(localStoreProvider).getMeta(erasureDueMetaKey);
    final due = DateTime.tryParse(raw ?? '');
    return due == null ? null : ErasureRequest(dueAt: due);
  }
}

final privacyRepositoryProvider = Provider<PrivacyRepository>(
  (ref) => ApiPrivacyRepository(ref),
);
