import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../data/api/api_exception.dart';
import '../../../data/api/api_transport.dart';
import '../../../data/database/local_store.dart';
import '../../../presentation/providers/auth_provider.dart';
import '../../../presentation/providers/providers.dart';
import '../../family/state/family_providers.dart';

/// "Remember this merchant" rule: `{id, pattern, categoryId}` (T-MOB-61, FR-AI-07).
class MerchantRule {
  const MerchantRule({
    required this.id,
    required this.pattern,
    required this.categoryId,
  });

  factory MerchantRule.fromJson(Map<String, dynamic> j) => MerchantRule(
        id: j['id'] as String,
        pattern: j['pattern'] as String,
        categoryId: j['categoryId'] as String,
      );

  final String id;
  final String pattern;
  final String categoryId;
}

/// Meta key holding rules created while offline, sent on the next call.
const String kRuleQueueMeta = 'rule_queue';

abstract class MerchantRuleRepository {
  /// `GET /v1/families/:id/merchant-rules`. Sends queued rules first.
  Future<List<MerchantRule>> list();

  /// `POST /v1/families/:id/merchant-rules`. Offline, the rule is kept in `Meta('rule_queue')`
  /// and sent later; returns false then.
  Future<bool> create({required String pattern, required String categoryId});

  /// `DELETE /v1/families/:id/merchant-rules/:ruleId`.
  Future<void> delete(String id);
}

class ApiMerchantRuleRepository implements MerchantRuleRepository {
  ApiMerchantRuleRepository(this._t, this._store, this._familyId);

  final ApiTransport _t;
  final LocalStore _store;
  final String _familyId;

  String get _base => '/v1/families/$_familyId/merchant-rules';

  Future<List<Map<String, dynamic>>> _queue() async {
    final raw = await _store.getMeta(kRuleQueueMeta);
    if (raw == null || raw.isEmpty) return [];
    return [
      for (final e in jsonDecode(raw) as List)
        Map<String, dynamic>.from(e as Map),
    ];
  }

  Future<void> _saveQueue(List<Map<String, dynamic>> q) =>
      _store.setMeta(kRuleQueueMeta, jsonEncode(q));

  Future<void> _flush() async {
    final q = await _queue();
    if (q.isEmpty) return;
    final rest = [...q];
    try {
      for (final r in q) {
        await _t.send('POST', _base, body: r);
        rest.remove(r);
      }
    } on ApiException catch (e) {
      if (e.status != 0) rethrow;
    } finally {
      await _saveQueue(rest);
    }
  }

  @override
  Future<List<MerchantRule>> list() async {
    try {
      await _flush();
    } on ApiException {
      // Queued rules stay queued; the list below shows what the server has.
    }
    final data = await _t.send('GET', _base);
    final rows = data is Map ? data['items'] ?? data['data'] : data;
    return [
      for (final r in rows as List)
        MerchantRule.fromJson(Map<String, dynamic>.from(r as Map)),
    ];
  }

  @override
  Future<bool> create({
    required String pattern,
    required String categoryId,
  }) async {
    final body = {'pattern': pattern, 'categoryId': categoryId};
    try {
      await _t.send('POST', _base, body: body);
      return true;
    } on ApiException catch (e) {
      if (e.status != 0) rethrow;
      final q = await _queue();
      if (!q.any((r) => r['pattern'] == pattern)) {
        await _saveQueue([...q, body]);
      }
      return false;
    }
  }

  @override
  Future<void> delete(String id) async {
    await _t.send('DELETE', '$_base/$id');
  }
}

/// In-memory repository for tests and for working before the backend answers.
class FakeMerchantRuleRepository implements MerchantRuleRepository {
  FakeMerchantRuleRepository([List<MerchantRule> rules = const []])
      : rules = [...rules];

  List<MerchantRule> rules;
  bool offline = false;

  /// Rules kept for later while offline (the stand-in for `Meta('rule_queue')`).
  final List<Map<String, String>> queued = [];

  /// Every create call that reached the "server".
  final List<Map<String, String>> posts = [];
  int _n = 0;

  void _post(Map<String, String> r) {
    posts.add(r);
    rules = [
      ...rules,
      MerchantRule(
        id: 'r-${_n++}',
        pattern: r['pattern']!,
        categoryId: r['categoryId']!,
      ),
    ];
  }

  @override
  Future<List<MerchantRule>> list() async {
    if (!offline) {
      queued.toList().forEach(_post);
      queued.clear();
    }
    return [...rules];
  }

  @override
  Future<bool> create({
    required String pattern,
    required String categoryId,
  }) async {
    final r = {'pattern': pattern, 'categoryId': categoryId};
    if (offline) {
      queued.add(r);
      return false;
    }
    _post(r);
    return true;
  }

  @override
  Future<void> delete(String id) async {
    rules = [
      for (final r in rules)
        if (r.id != id) r,
    ];
  }
}

/// The real repository; tests override it with [FakeMerchantRuleRepository].
final merchantRuleRepositoryProvider = Provider<MerchantRuleRepository>((ref) {
  final family = ref.watch(currentFamilyProvider).valueOrNull;
  if (family == null) return FakeMerchantRuleRepository();
  return ApiMerchantRuleRepository(
    ref.watch(apiClientProvider).transport,
    ref.watch(localStoreProvider),
    family.id,
  );
});

/// The rules shown on the list screen.
final merchantRulesProvider = FutureProvider.autoDispose<List<MerchantRule>>(
  (ref) => ref.watch(merchantRuleRepositoryProvider).list(),
);
