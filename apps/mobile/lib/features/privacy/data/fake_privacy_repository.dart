import 'privacy_repository.dart';

/// In memory. [statuses] are the phases `exportStatus` returns one after the other (the last
/// one repeats). [erasures] records every accepted `scheduleErasure` digits.
class FakePrivacyRepository implements PrivacyRepository {
  FakePrivacyRepository({
    List<ExportPhase>? statuses,
    this.url = 'https://files.example/export.zip',
    DateTime? now,
  })  : statuses = [
          ...(statuses ?? [ExportPhase.ready]),
        ],
        _now = now ?? DateTime(2026, 12, 19);

  final List<ExportPhase> statuses;
  final String url;
  final DateTime _now;

  int exportRequests = 0;
  int statusCalls = 0;
  final List<String> erasures = [];
  int cancels = 0;
  ErasureRequest? _pending;

  @override
  Future<ExportJob> requestExport() async {
    exportRequests++;
    return const ExportJob(id: 'e1', phase: ExportPhase.pending);
  }

  @override
  Future<ExportJob> exportStatus(String id) async {
    final i = statusCalls < statuses.length ? statusCalls : statuses.length - 1;
    statusCalls++;
    final phase = statuses[i];
    return ExportJob(
      id: id,
      phase: phase,
      url: phase == ExportPhase.ready ? url : null,
    );
  }

  @override
  Future<ErasureRequest> scheduleErasure(String confirmLast3) async {
    erasures.add(confirmLast3);
    return _pending = ErasureRequest(dueAt: _now.add(const Duration(days: 30)));
  }

  @override
  Future<void> cancelErasure() async {
    cancels++;
    _pending = null;
  }

  @override
  Future<ErasureRequest?> pendingErasure() async => _pending;
}
