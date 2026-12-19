import 'package:flutter_riverpod/flutter_riverpod.dart';

enum SyncStatus { idle, syncing, offline, error }

/// What the Home banner and F4 show about syncing (FR-SYNC-07).
class SyncState {
  final SyncStatus status;
  final int pendingCount;
  final DateTime? lastSyncedAt;
  final String? lastError;
  const SyncState({
    this.status = SyncStatus.idle,
    this.pendingCount = 0,
    this.lastSyncedAt,
    this.lastError,
  });

  SyncState copyWith({
    SyncStatus? status,
    int? pendingCount,
    DateTime? lastSyncedAt,
    String? lastError,
    bool clearError = false,
  }) =>
      SyncState(
        status: status ?? this.status,
        pendingCount: pendingCount ?? this.pendingCount,
        lastSyncedAt: lastSyncedAt ?? this.lastSyncedAt,
        lastError: clearError ? null : (lastError ?? this.lastError),
      );
}

class SyncStateNotifier extends StateNotifier<SyncState> {
  SyncStateNotifier([super.initial = const SyncState()]);

  void started() => state = state.copyWith(status: SyncStatus.syncing);

  void succeeded(DateTime at, {int? pending}) => state = state.copyWith(
        status: SyncStatus.idle,
        lastSyncedAt: at,
        pendingCount: pending,
        clearError: true,
      );

  void wentOffline() => state = state.copyWith(status: SyncStatus.offline);

  void failed(String message) =>
      state = state.copyWith(status: SyncStatus.error, lastError: message);

  void setPending(int count) => state = state.copyWith(pendingCount: count);

  /// A run that did nothing because another one is running keeps the previous status.
  void skipped() => state = state.copyWith(
        status:
            state.status == SyncStatus.syncing ? SyncStatus.idle : state.status,
      );
}

final syncStateProvider = StateNotifierProvider<SyncStateNotifier, SyncState>(
  (ref) => SyncStateNotifier(),
);
