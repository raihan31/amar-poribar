import 'dart:convert';

import '../../../data/api/api_exception.dart';
import '../../../data/api/budget_api.dart';
import '../../../data/database/local_store.dart';

/// A monthly template `{id,name,type,amountPaisa,categoryId,accountId,dayOfMonth,startsOn,endsOn,
/// remindDaysBefore,active}` (FR-REC-01).
class RecurringTemplate {
  const RecurringTemplate({
    required this.id,
    required this.name,
    this.type = 'expense',
    required this.amountPaisa,
    this.categoryId,
    this.accountId,
    required this.dayOfMonth,
    required this.startsOn,
    this.endsOn,
    this.remindDaysBefore = 2,
    this.active = true,
  });

  factory RecurringTemplate.fromJson(Map<String, dynamic> j) =>
      RecurringTemplate(
        id: j['id'] as String,
        name: (j['name'] as String?) ?? '',
        type: (j['type'] as String?) ?? 'expense',
        amountPaisa: (j['amountPaisa'] as num).toInt(),
        categoryId: j['categoryId'] as String?,
        accountId: j['accountId'] as String?,
        dayOfMonth: (j['dayOfMonth'] as num).toInt(),
        startsOn: (j['startsOn'] as String?) ?? '',
        endsOn: j['endsOn'] as String?,
        remindDaysBefore: (j['remindDaysBefore'] as num?)?.toInt() ?? 2,
        active: (j['active'] as bool?) ?? true,
      );

  final String id;
  final String name;
  final String type;
  final int amountPaisa;
  final String? categoryId;
  final String? accountId;
  final int dayOfMonth;
  final String startsOn;
  final String? endsOn;
  final int remindDaysBefore;
  final bool active;

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'type': type,
        'amountPaisa': amountPaisa,
        'categoryId': categoryId,
        'accountId': accountId,
        'dayOfMonth': dayOfMonth,
        'startsOn': startsOn,
        'endsOn': endsOn,
        'remindDaysBefore': remindDaysBefore,
        'active': active,
      };
}

/// This month's template waiting for a yes or no (FR-TXN-06). [dueOn] is `YYYY-MM-DD`.
class RecurringDraft {
  const RecurringDraft(this.template, this.dueOn);

  final RecurringTemplate template;
  final String dueOn;

  String get month => dueOn.substring(0, 7);
  int get day => int.tryParse(dueOn.substring(8, 10)) ?? template.dayOfMonth;
}

/// What the form hands back.
class RecurringInput {
  const RecurringInput({
    required this.name,
    required this.amountPaisa,
    required this.dayOfMonth,
    this.categoryId,
    this.accountId,
    this.remindDaysBefore = 2,
    this.active = true,
  });

  final String name;
  final int amountPaisa;
  final int dayOfMonth;
  final String? categoryId;
  final String? accountId;
  final int remindDaysBefore;
  final bool active;
}

enum ConfirmOutcome {
  /// One transaction was recorded.
  added,

  /// The month was already confirmed elsewhere: the card just goes away.
  alreadyConfirmed,
}

/// Recurring bills of the active family (FR-REC-01..03).
abstract class RecurringRepository {
  Future<List<RecurringTemplate>> templates();

  /// Drafts of this month that still need an answer.
  Future<List<RecurringDraft>> drafts();

  /// Records the draft once. A second call for the same month does nothing more.
  Future<ConfirmOutcome> confirm(RecurringDraft draft);

  Future<void> skip(RecurringDraft draft);

  /// Creates a template, or changes [id].
  Future<void> save(RecurringInput input, {String? id});
}

/// "YYYY-MM-DD" and "YYYY-MM" of now in Asia/Dhaka (UTC+6).
String dhakaToday(DateTime nowUtc) {
  final d = nowUtc.toUtc().add(const Duration(hours: 6));
  return '${d.year.toString().padLeft(4, '0')}-'
      '${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
}

const _cacheKey = 'recurring_cache';
const _doneKey = 'recurring_done';

/// Server first; the last list is kept in `Meta` so the screen and local reminders work offline.
///
/// Decision: the server's `confirm` writes the transaction itself, so an online confirm does not
/// also insert one locally (the next sync brings it, and a local copy would be a duplicate). Only
/// when the phone is offline the transaction is added locally (template category/account,
/// `source: manual`) and the month is remembered in `Meta('recurring_done')` so the card is gone.
class ApiRecurringRepository implements RecurringRepository {
  ApiRecurringRepository(
    this._store,
    this._api,
    this._familyId, {
    DateTime Function()? clock,
  }) : _clock = clock ?? DateTime.now;

  final LocalStore _store;
  final BudgetApi _api;
  final String _familyId;
  final DateTime Function() _clock;

  bool _offline(ApiException e) => e.status == 0 || e.status >= 500;

  @override
  Future<List<RecurringTemplate>> templates() async {
    try {
      final rows = await _api.recurringRaw(_familyId);
      await _store.setMeta('${_cacheKey}_$_familyId', jsonEncode(rows));
      return [for (final r in rows) RecurringTemplate.fromJson(r)];
    } catch (_) {
      final raw = await _store.getMeta('${_cacheKey}_$_familyId');
      if (raw == null) return const [];
      return [
        for (final r in jsonDecode(raw) as List)
          RecurringTemplate.fromJson((r as Map).cast<String, dynamic>()),
      ];
    }
  }

  Future<Set<String>> _done(String month) async {
    final raw = await _store.getMeta('${_doneKey}_$_familyId');
    if (raw == null) return {};
    final m = jsonDecode(raw) as Map<String, dynamic>;
    return {for (final x in (m[month] as List? ?? const [])) x as String};
  }

  Future<void> _markDone(String month, String id) async {
    final done = await _done(month)
      ..add(id);
    await _store.setMeta(
      '${_doneKey}_$_familyId',
      jsonEncode({month: done.toList()}),
    );
  }

  @override
  Future<List<RecurringDraft>> drafts() async {
    final month = dhakaToday(_clock()).substring(0, 7);
    try {
      final rows = await _api.recurringDrafts(_familyId, month);
      final done = await _done(month);
      return [
        for (final r in rows)
          if (!done.contains(r['id']))
            RecurringDraft(
              RecurringTemplate.fromJson(r),
              (r['dueOn'] as String?) ?? '$month-01',
            ),
      ];
    } catch (_) {
      return const [];
    }
  }

  @override
  Future<ConfirmOutcome> confirm(RecurringDraft draft) async {
    final t = draft.template;
    try {
      await _api.confirmRecurring(_familyId, t.id, draft.month);
      return ConfirmOutcome.added;
    } on ApiException catch (e) {
      if (e.status == 409) return ConfirmOutcome.alreadyConfirmed;
      if (!_offline(e)) rethrow;
    }
    if ((await _done(draft.month)).contains(t.id)) {
      return ConfirmOutcome.alreadyConfirmed;
    }
    await _store.addTransaction(
      type: t.type,
      amountPaisa: t.amountPaisa,
      occurredAt: DateTime.parse('${draft.dueOn}T12:00:00+06:00'),
      categoryId: t.categoryId,
      accountId: t.accountId,
      note: t.name,
      familyId: _familyId,
    );
    await _markDone(draft.month, t.id);
    return ConfirmOutcome.added;
  }

  @override
  Future<void> skip(RecurringDraft draft) =>
      _api.skipRecurring(_familyId, draft.template.id, draft.month);

  @override
  Future<void> save(RecurringInput i, {String? id}) async {
    if (id == null) {
      await _api.createRecurring(_familyId, {
        'name': i.name,
        'type': 'expense',
        'amountPaisa': i.amountPaisa,
        'categoryId': i.categoryId,
        'accountId': i.accountId,
        'dayOfMonth': i.dayOfMonth,
        'startsOn': dhakaToday(_clock()),
        'remindDaysBefore': i.remindDaysBefore,
      });
    } else {
      await _api.updateRecurring(_familyId, id, {
        'name': i.name,
        'amountPaisa': i.amountPaisa,
        'categoryId': i.categoryId,
        'accountId': i.accountId,
        'dayOfMonth': i.dayOfMonth,
        'remindDaysBefore': i.remindDaysBefore,
        'active': i.active,
      });
    }
  }
}

/// No family chosen yet.
class EmptyRecurringRepository implements RecurringRepository {
  const EmptyRecurringRepository();

  @override
  Future<List<RecurringTemplate>> templates() async => const [];

  @override
  Future<List<RecurringDraft>> drafts() async => const [];

  @override
  Future<ConfirmOutcome> confirm(RecurringDraft draft) async =>
      ConfirmOutcome.alreadyConfirmed;

  @override
  Future<void> skip(RecurringDraft draft) async {}

  @override
  Future<void> save(RecurringInput input, {String? id}) async {}
}

/// In-memory repository for tests. Confirming records one entry in [confirmed] per template and
/// month; asking again returns [ConfirmOutcome.alreadyConfirmed].
class FakeRecurringRepository implements RecurringRepository {
  FakeRecurringRepository({
    List<RecurringTemplate> templates = const [],
    List<RecurringDraft> drafts = const [],
  })  : _templates = [...templates],
        _drafts = [...drafts];

  final List<RecurringTemplate> _templates;
  final List<RecurringDraft> _drafts;
  final List<RecurringDraft> confirmed = [];
  final List<RecurringDraft> skipped = [];
  final List<(RecurringInput, String?)> saved = [];

  @override
  Future<List<RecurringTemplate>> templates() async => [..._templates];

  @override
  Future<List<RecurringDraft>> drafts() async => [..._drafts];

  @override
  Future<ConfirmOutcome> confirm(RecurringDraft draft) async {
    final id = draft.template.id;
    if (confirmed.any((d) => d.template.id == id && d.month == draft.month)) {
      _drafts.removeWhere((d) => d.template.id == id);
      return ConfirmOutcome.alreadyConfirmed;
    }
    await Future<void>.delayed(const Duration(milliseconds: 10));
    confirmed.add(draft);
    _drafts.removeWhere((d) => d.template.id == id);
    return ConfirmOutcome.added;
  }

  @override
  Future<void> skip(RecurringDraft draft) async {
    skipped.add(draft);
    _drafts.removeWhere((d) => d.template.id == draft.template.id);
  }

  @override
  Future<void> save(RecurringInput input, {String? id}) async {
    saved.add((input, id));
    final t = RecurringTemplate(
      id: id ?? 'r-${_templates.length + 1}',
      name: input.name,
      amountPaisa: input.amountPaisa,
      categoryId: input.categoryId,
      accountId: input.accountId,
      dayOfMonth: input.dayOfMonth,
      startsOn: '2026-01-01',
      remindDaysBefore: input.remindDaysBefore,
      active: input.active,
    );
    final i = _templates.indexWhere((x) => x.id == t.id);
    if (i >= 0) {
      _templates[i] = t;
    } else {
      _templates.add(t);
    }
  }
}
