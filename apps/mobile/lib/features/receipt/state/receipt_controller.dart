import 'dart:async';
import 'dart:io';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:http/http.dart' as http;
import 'package:uuid/uuid.dart';

import '../../../data/api/api_exception.dart';
import '../../../presentation/providers/auth_provider.dart'
    show apiClientProvider;
import '../../../presentation/providers/providers.dart';
import '../../entry/data/entry_repository.dart'
    show AiUnavailable, QueuedOffline, QuotaExceeded;
import '../../entry/state/entry_controller.dart';
import '../../family/state/family_providers.dart';
import '../../transactions/state/add_expense_controller.dart';
import '../data/receipt_image.dart';
import '../data/receipt_repository.dart';

final receiptRepositoryProvider = Provider<ReceiptRepository>((ref) {
  final client = http.Client();
  ref.onDispose(client.close);
  return ApiReceiptRepository(
    store: ref.watch(localStoreProvider),
    remote: (mediaType, b64) async {
      final family = await ref.read(currentFamilyProvider.future);
      return await ref.read(apiClientProvider).transport.send(
        'POST',
        '/v1/families/${family.id}/ai/receipt',
        body: {'mediaType': mediaType, 'imageBase64': b64},
      ) as Map<String, dynamic>;
    },
    attachRemote: (txnId, file) async {
      final family = await ref.read(currentFamilyProvider.future);
      return attachViaApi(
        ref.read(apiClientProvider).transport,
        client,
        family.id,
        txnId,
        file,
      );
    },
  );
});

/// Camera, gallery and JPEG encoder; tests override it.
final receiptImagePlatformProvider = Provider<ReceiptImagePlatform>(
  (_) => PluginReceiptImagePlatform(),
);

enum ReceiptPhase { idle, working, result, saving }

enum ReceiptProblem { quota, offline, unavailable, tooLarge, other }

enum ReceiptSave { saved, mismatch, nothing }

/// Lines with the same category, shown as one row of D6.
class ReceiptGroup {
  const ReceiptGroup(this.categoryKey, this.lines);
  final String categoryKey;
  final List<ReceiptLine> lines;
  int get amountPaisa => lines.fold(0, (a, l) => a + l.amountPaisa);
  String get items =>
      lines.map((l) => l.text).where((t) => t.isNotEmpty).join(', ');
}

const _fallbackKey = 'other_expense';

class ReceiptState {
  const ReceiptState({
    this.phase = ReceiptPhase.idle,
    this.photo,
    this.lines = const [],
    this.totalPaisa = 0,
    this.attach = true,
    this.problem,
    this.mismatch = false,
    this.pendingId,
  });

  final ReceiptPhase phase;
  final File? photo;
  final List<ReceiptLine> lines;
  final int totalPaisa;
  final bool attach;
  final ReceiptProblem? problem;
  final bool mismatch;
  final String? pendingId;

  int get sumPaisa => lines.fold(0, (a, l) => a + l.amountPaisa);
  bool get sumsMatch => sumPaisa == totalPaisa;

  List<ReceiptGroup> get groups {
    final by = <String, List<ReceiptLine>>{};
    for (final l in lines) {
      by.putIfAbsent(l.categoryKey ?? _fallbackKey, () => []).add(l);
    }
    return [for (final e in by.entries) ReceiptGroup(e.key, e.value)];
  }

  ReceiptState copyWith({
    ReceiptPhase? phase,
    List<ReceiptLine>? lines,
    int? totalPaisa,
    bool? attach,
    bool? mismatch,
  }) =>
      ReceiptState(
        phase: phase ?? this.phase,
        photo: photo,
        lines: lines ?? this.lines,
        totalPaisa: totalPaisa ?? this.totalPaisa,
        attach: attach ?? this.attach,
        problem: problem,
        mismatch: mismatch ?? this.mismatch,
        pendingId: pendingId,
      );
}

class ReceiptController extends StateNotifier<ReceiptState> {
  ReceiptController(this._ref) : super(const ReceiptState());

  final Ref _ref;
  bool _attached = false;

  /// Shows [r] at once (tests and goldens).
  void seed(ReceiptResult r, {File? photo}) => state = ReceiptState(
        phase: ReceiptPhase.result,
        photo: photo,
        lines: r.lines,
        totalPaisa: r.totalPaisa,
      );

  /// Opens a result that was parsed while the phone was offline (F4).
  Future<void> loadQueued(String pendingId) async {
    final ready =
        await _ref.read(receiptRepositoryProvider).readyResult(pendingId);
    if (ready == null || !mounted) return;
    state = ReceiptState(
      phase: ReceiptPhase.result,
      photo: ready.file,
      lines: ready.result.lines,
      totalPaisa: ready.result.totalPaisa,
      pendingId: pendingId,
    );
  }

  /// Takes or chooses a photo, shrinks it and reads it. Returns false when cancelled.
  Future<bool> capture(ReceiptSource source) async {
    final platform = _ref.read(receiptImagePlatformProvider);
    final picked = await platform.pick(source);
    if (picked == null || !mounted) return false;
    state = const ReceiptState(phase: ReceiptPhase.working);
    try {
      final jpeg = await compressReceipt(File(picked), platform);
      if (!mounted) return true;
      state = ReceiptState(phase: ReceiptPhase.working, photo: jpeg);
      final r = await _ref.read(receiptRepositoryProvider).parse(jpeg);
      if (!mounted) return true;
      state = ReceiptState(
        phase: r.lines.isEmpty ? ReceiptPhase.idle : ReceiptPhase.result,
        photo: jpeg,
        lines: r.lines,
        totalPaisa: r.totalPaisa,
        problem: r.lines.isEmpty ? ReceiptProblem.other : null,
      );
    } on ReceiptTooLarge {
      _fail(ReceiptProblem.tooLarge);
    } on QuotaExceeded {
      _fail(ReceiptProblem.quota);
    } on QueuedOffline {
      _fail(ReceiptProblem.offline);
    } on AiUnavailable {
      _fail(ReceiptProblem.unavailable);
    } on ApiException {
      _fail(ReceiptProblem.other);
    }
    return true;
  }

  void _fail(ReceiptProblem p) {
    if (mounted) state = ReceiptState(problem: p);
  }

  void setGroupCategory(String from, String to) {
    state = state.copyWith(
      lines: [
        for (final l in state.lines)
          (l.categoryKey ?? _fallbackKey) == from
              ? l.copyWith(categoryKey: to)
              : l,
      ],
      mismatch: false,
    );
  }

  /// Sets the amount of one category row; the first line of the row takes the difference.
  void setGroupAmount(String key, int paisa) {
    final lines = [...state.lines];
    final idx = [
      for (var i = 0; i < lines.length; i++)
        if ((lines[i].categoryKey ?? _fallbackKey) == key) i,
    ];
    if (idx.isEmpty || paisa < 0) return;
    final others = idx.skip(1).fold<int>(0, (a, i) => a + lines[i].amountPaisa);
    lines[idx.first] = lines[idx.first].copyWith(amountPaisa: paisa - others);
    state = state.copyWith(lines: lines, mismatch: false);
  }

  void setTotal(int paisa) =>
      state = state.copyWith(totalPaisa: paisa, mismatch: false);

  void toggleAttach() => state = state.copyWith(attach: !state.attach);

  Future<void> discard() async {
    final id = state.pendingId;
    if (id != null) {
      await _ref.read(receiptRepositoryProvider).discardQueued(id);
    }
    if (mounted) state = const ReceiptState();
  }

  /// One category saves one entry; several save a split group of child entries that share a
  /// `splitGroupId` and add up to the memo total (FR-TXN-08). Blocks when they do not add up.
  Future<ReceiptSave> save() async {
    if (state.phase != ReceiptPhase.result || state.lines.isEmpty) {
      return ReceiptSave.nothing;
    }
    if (!state.sumsMatch || state.sumPaisa <= 0) {
      state = state.copyWith(mismatch: true);
      return ReceiptSave.mismatch;
    }
    final before = state;
    state = state.copyWith(phase: ReceiptPhase.saving);
    try {
      final family = await _ref.read(currentFamilyProvider.future);
      final me = await _ref.read(myUserIdProvider.future);
      final store = _ref.read(localStoreProvider);
      final repo = _ref.read(transactionRepositoryProvider);
      final now = _ref.read(entryClockProvider)();
      final accountId = await store.accountIdForType('cash');
      final groups = before.groups;
      final splitId = groups.length > 1 ? const Uuid().v4() : null;
      String? first;
      for (final g in groups) {
        final id = await repo.add(
          familyId: family.id,
          type: 'expense',
          amountPaisa: g.amountPaisa,
          occurredAt: now,
          categoryId: await store.categoryIdForKey(g.categoryKey),
          accountId: accountId,
          note: g.items.isEmpty ? null : g.items,
          source: 'receipt',
          splitGroupId: splitId,
          paidByUserId: me,
          createdBy: me,
        );
        first ??= id;
      }
      final photo = before.photo;
      if (before.attach && photo != null && first != null && !_attached) {
        _attached = true;
        // Best effort: the picture is a bonus, the entries are already safe on the phone.
        try {
          await _ref.read(receiptRepositoryProvider).attach(first, photo);
        } catch (_) {
          _attached = false;
        }
      }
      final pending = before.pendingId;
      if (pending != null) {
        await _ref.read(receiptRepositoryProvider).discardQueued(pending);
      }
      unawaited(_ref.read(entryAfterSaveProvider)());
      if (mounted) state = const ReceiptState();
      return ReceiptSave.saved;
    } catch (_) {
      if (mounted) state = before;
      rethrow;
    }
  }
}

final receiptControllerProvider =
    StateNotifierProvider.autoDispose<ReceiptController, ReceiptState>(
  (ref) => ReceiptController(ref),
);
