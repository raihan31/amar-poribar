import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../data/api/api_providers.dart';
import '../../../data/database/database.dart';
import '../../../presentation/providers/auth_provider.dart'
    show apiClientProvider;
import '../../../presentation/providers/providers.dart';
import '../../family/state/active_family.dart';
import '../data/billing_repository.dart';

/// The billing of the active family. Tests override it with [FakeBillingRepository].
final billingRepositoryProvider = Provider<BillingRepository>((ref) {
  final family = ref.watch(activeFamilyProvider);
  if (family == null) return const EmptyBillingRepository();
  return ApiBillingRepository(
    ref.watch(billingApiProvider),
    family.id,
    store: ref.watch(localStoreProvider),
    entitlements: () => ref.read(apiClientProvider).entitlements(family.id),
  );
});

final plansProvider = FutureProvider.autoDispose<List<BillingPlan>>(
  (ref) => ref.watch(billingRepositoryProvider).plans(),
);

final subscriptionProvider = FutureProvider.autoDispose<BillingSubscription>(
  (ref) => ref.watch(billingRepositoryProvider).subscription(),
);

final invoicesProvider = FutureProvider.autoDispose<List<Invoice>>(
  (ref) => ref.watch(billingRepositoryProvider).invoices(),
);

/// The cached entitlements row of the active family (null before the first sync). Watches the
/// table so the quota card follows an upgrade at once.
final entitlementsProvider = StreamProvider<CachedEntitlement?>((ref) {
  final family = ref.watch(activeFamilyProvider);
  if (family == null) return Stream.value(null);
  final db = ref.watch(localStoreProvider).db;
  return (db.select(
    db.cachedEntitlements,
  )..where((e) => e.familyId.equals(family.id)))
      .watchSingleOrNull();
});

/// True when this month's AI quota is used up (a quota of 0 means no AI on the plan, not "used").
final aiQuotaUsedUpProvider = Provider<bool>((ref) {
  final e = ref.watch(entitlementsProvider).valueOrNull;
  return e != null && e.aiQuotaMonth > 0 && e.aiUsedMonth >= e.aiQuotaMonth;
});

/// Opens a payment page in the external browser. Tests override it. False when nothing opened.
final checkoutLauncherProvider = Provider<Future<bool> Function(Uri url)>(
  (ref) => (url) => launchUrl(url, mode: LaunchMode.externalApplication),
);

/// How the return screen waits for the provider's callback: every [interval], up to [timeout]
/// (60 s, T-MOB-65). Tests shorten both.
class BillingPollConfig {
  const BillingPollConfig({
    this.interval = const Duration(seconds: 3),
    this.timeout = const Duration(seconds: 60),
  });
  final Duration interval;
  final Duration timeout;
}

final billingPollConfigProvider = Provider<BillingPollConfig>(
  (_) => const BillingPollConfig(),
);
