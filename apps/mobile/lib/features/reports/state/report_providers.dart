import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../data/api/api_providers.dart';
import '../../../presentation/providers/providers.dart';
import '../../family/state/active_family.dart';
import '../../family/state/family_providers.dart';
import '../../home/state/home_providers.dart';
import '../../transactions/state/add_expense_controller.dart';
import '../data/remittance_repository.dart';
import '../data/report_repository.dart';

/// The real repository; tests override it with [FakeReportRepository].
final reportRepositoryProvider = Provider<ReportRepository>(
  (ref) => ApiReportRepository(
    ref.watch(reportApiProvider),
    ref.watch(localStoreProvider),
    ref.watch(transactionRepositoryProvider),
    familyId: () => ref.read(activeFamilyProvider)?.id,
    viewerUserId: () => ref.read(myUserIdProvider).valueOrNull,
    memberNames: () async => {
      for (final m in await ref.read(membersProvider.future)) m.userId: m.name,
    },
  ),
);

enum ReportSegment { category, member, account }

final reportSegmentProvider = StateProvider.autoDispose<ReportSegment>(
  (_) => ReportSegment.category,
);

/// 6 or 12.
final reportTrendMonthsProvider = StateProvider.autoDispose<int>((_) => 6);

final reportSummaryProvider = FutureProvider.autoDispose<ReportData>(
  (ref) =>
      ref.watch(reportRepositoryProvider).summary(ref.watch(homeMonthProvider)),
);

final reportTrendProvider = FutureProvider.autoDispose<List<TrendPoint>>(
  (ref) => ref.watch(reportRepositoryProvider).trend(
        ref.watch(homeMonthProvider),
        ref.watch(reportTrendMonthsProvider),
      ),
);

/// The real repository; tests override it with [FakeRemittanceRepository].
final remittanceRepositoryProvider = Provider<RemittanceRepository>(
  (ref) => ApiRemittanceRepository(
    ref.watch(reportApiProvider),
    () => ref.read(activeFamilyProvider)?.id,
  ),
);

/// The last six months ending at the home month, oldest first (E6).
final remitMonthsProvider = FutureProvider.autoDispose<List<RemitMonth>>((ref) {
  final to = ref.watch(homeMonthProvider);
  return ref
      .watch(remittanceRepositoryProvider)
      .months(from: shiftReportMonth(to, -5), to: to);
});
