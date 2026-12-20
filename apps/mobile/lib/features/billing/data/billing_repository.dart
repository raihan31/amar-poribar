import '../../../data/api/api_exception.dart';
import '../../../data/api/billing_api.dart';
import '../../../data/database/local_store.dart';
import '../../../domain/models/api/engage.dart' show Invoice;

export '../../../domain/models/api/engage.dart' show Invoice;

/// One plan from `GET /plans` (T-MOB-65 contract). Prices are paisa; [priceYearlyPaisa] is null
/// when the plan has no yearly price. [historyMonths] null means all history.
class BillingPlan {
  const BillingPlan({
    required this.code,
    required this.name,
    this.priceMonthlyPaisa = 0,
    this.priceYearlyPaisa,
    this.members = 0,
    this.aiQuotaMonth = 0,
    this.historyMonths,
    this.features = const [],
  });

  final String code;
  final String name;
  final int priceMonthlyPaisa;
  final int? priceYearlyPaisa;
  final int members;
  final int aiQuotaMonth;
  final int? historyMonths;
  final List<String> features;

  factory BillingPlan.fromJson(Map<String, dynamic> j) {
    final limits = (j['limits'] as Map?)?.cast<String, dynamic>() ?? const {};
    int? n(Object? v) => (v as num?)?.toInt();
    return BillingPlan(
      code: j['code'] as String,
      name: (j['name'] ?? j['nameBn'] ?? j['code']) as String,
      priceMonthlyPaisa: n(j['priceMonthlyPaisa'] ?? j['pricePaisa']) ?? 0,
      priceYearlyPaisa: n(j['priceYearlyPaisa']),
      members: n(limits['members'] ?? j['memberLimit']) ?? 0,
      aiQuotaMonth: n(limits['aiQuotaMonth'] ?? j['aiQuotaMonth']) ?? 0,
      historyMonths: n(limits['historyMonths'] ?? j['historyMonths']),
      features: [for (final f in (j['features'] as List?) ?? const []) '$f'],
    );
  }
}

/// `{planCode, status, currentPeriodEnd}`. [active] is the plan being paid and running.
class BillingSubscription {
  const BillingSubscription({
    required this.planCode,
    required this.status,
    this.currentPeriodEnd,
  });

  final String planCode;
  final String status;
  final String? currentPeriodEnd;

  bool get active => status == 'active';

  factory BillingSubscription.fromJson(Map<String, dynamic> j) =>
      BillingSubscription(
        planCode: j['planCode'] as String,
        status: j['status'] as String,
        currentPeriodEnd: j['currentPeriodEnd'] as String?,
      );
}

/// `POST …/checkout` answer: open [checkoutUrl] in the browser, then watch [paymentId].
class BillingCheckout {
  const BillingCheckout(this.checkoutUrl, this.paymentId);
  final String checkoutUrl;
  final String paymentId;
}

/// Plans, payment and invoices of the active family (FR-BILL-01..06).
abstract class BillingRepository {
  Future<List<BillingPlan>> plans();
  Future<BillingSubscription> subscription();

  /// [interval] is `month` or `year`; [provider] is `bkash`, `nagad` or `card`.
  Future<BillingCheckout> checkout({
    required String planCode,
    required String interval,
    required String provider,
  });

  Future<void> cancel();
  Future<List<Invoice>> invoices();
}

/// Nothing to show: no family yet.
class EmptyBillingRepository implements BillingRepository {
  const EmptyBillingRepository();

  @override
  Future<List<BillingPlan>> plans() async => const [];

  @override
  Future<BillingSubscription> subscription() async =>
      const BillingSubscription(planCode: 'free', status: 'active');

  @override
  Future<BillingCheckout> checkout({
    required String planCode,
    required String interval,
    required String provider,
  }) =>
      throw ApiException(0, 'no family');

  @override
  Future<void> cancel() async {}

  @override
  Future<List<Invoice>> invoices() async => const [];
}

/// The billing REST API. When the subscription is seen `active`, the cached entitlements are
/// refreshed (so the quota card and limits follow the new plan).
class ApiBillingRepository implements BillingRepository {
  ApiBillingRepository(
    this._api,
    this._familyId, {
    LocalStore? store,
    Future<Map<String, dynamic>> Function()? entitlements,
  })  : _store = store,
        _entitlements = entitlements;

  final BillingApi _api;
  final String _familyId;
  final LocalStore? _store;
  final Future<Map<String, dynamic>> Function()? _entitlements;

  @override
  Future<List<BillingPlan>> plans() async => [
        for (final p in await _api.plansRaw())
          BillingPlan.fromJson((p as Map).cast<String, dynamic>()),
      ];

  @override
  Future<BillingSubscription> subscription() async {
    final sub = BillingSubscription.fromJson(
      await _api.subscriptionRaw(_familyId),
    );
    final store = _store;
    final entitlements = _entitlements;
    if (sub.active && store != null && entitlements != null) {
      try {
        await store.replaceEntitlements(_familyId, await entitlements());
      } catch (_) {
        // The next sync brings the entitlements; the plan itself is already active.
      }
    }
    return sub;
  }

  @override
  Future<BillingCheckout> checkout({
    required String planCode,
    required String interval,
    required String provider,
  }) async {
    final r = await _api.checkout(_familyId, {
      'planCode': planCode,
      'interval': interval,
      'provider': provider,
    });
    return BillingCheckout(
      r['checkoutUrl'] as String,
      r['paymentId'] as String,
    );
  }

  @override
  Future<void> cancel() => _api.cancel(_familyId);

  @override
  Future<List<Invoice>> invoices() => _api.invoices(_familyId);
}

/// In-memory gateway for tests: [checkout] records the call; [completePayment] is the provider
/// calling back, which makes the subscription `active` and upgrades the entitlements row.
class FakeBillingRepository implements BillingRepository {
  FakeBillingRepository({
    List<BillingPlan>? plans,
    this.current = const BillingSubscription(
      planCode: 'free',
      status: 'active',
    ),
    this.invoiceList = const [],
    this.store,
    this.familyId = 'f1',
  }) : _plans = plans ?? defaultPlans;

  /// The three plans of Plans.dc.html.
  static const defaultPlans = [
    BillingPlan(
      code: 'free',
      name: 'ফ্রি',
      members: 3,
      aiQuotaMonth: 100,
      historyMonths: 6,
    ),
    BillingPlan(
      code: 'plus',
      name: 'পরিবার প্লাস',
      priceMonthlyPaisa: 9900,
      priceYearlyPaisa: 99900,
      members: 8,
      aiQuotaMonth: 1000,
      features: ['receipt', 'ask'],
    ),
    BillingPlan(
      code: 'probashi',
      name: 'প্রবাসী',
      priceMonthlyPaisa: 14900,
      members: 8,
      aiQuotaMonth: 1000,
      features: ['receipt', 'ask', 'remit'],
    ),
  ];

  final List<BillingPlan> _plans;
  BillingSubscription current;
  List<Invoice> invoiceList;

  /// When set, [completePayment] writes the new entitlements here.
  final LocalStore? store;
  final String familyId;

  /// Every checkout call, in order.
  final List<({String planCode, String interval, String provider})> checkouts =
      [];
  int cancels = 0;
  Object? failWith;
  int _seq = 0;
  String? _pendingPlan;

  @override
  Future<List<BillingPlan>> plans() async => _plans;

  @override
  Future<BillingSubscription> subscription() async {
    final err = failWith;
    if (err != null) throw err;
    return current;
  }

  @override
  Future<BillingCheckout> checkout({
    required String planCode,
    required String interval,
    required String provider,
  }) async {
    checkouts.add((planCode: planCode, interval: interval, provider: provider));
    _pendingPlan = planCode;
    final id = 'pay${++_seq}';
    return BillingCheckout('https://pay.example/$provider/$id', id);
  }

  /// The provider's callback: the pending plan becomes active.
  Future<void> completePayment() async {
    final code = _pendingPlan ?? 'plus';
    current = BillingSubscription(
      planCode: code,
      status: 'active',
      currentPeriodEnd: '2026-12-09',
    );
    final plan = _plans.firstWhere((p) => p.code == code);
    await store?.replaceEntitlements(familyId, {
      'planCode': plan.code,
      'memberLimit': plan.members,
      'aiQuotaMonth': plan.aiQuotaMonth,
      'aiUsedMonth': 0,
      'historyMonths': plan.historyMonths,
    });
  }

  @override
  Future<void> cancel() async {
    cancels++;
    current = BillingSubscription(
      planCode: current.planCode,
      status: 'cancelled',
      currentPeriodEnd: current.currentPeriodEnd,
    );
  }

  @override
  Future<List<Invoice>> invoices() async => invoiceList;
}
