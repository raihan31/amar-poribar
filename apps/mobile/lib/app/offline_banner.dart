import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/errors/error_mapper.dart';
import '../core/system/system_channel.dart';
import '../data/sync/sync_state.dart';
import '../l10n/gen/app_localizations.dart';
import '../ui/banner_strip.dart';

/// Set when the API answered `423 family_suspended`: the family is view-only (FR-ONB-03).
final familySuspendedProvider = StateProvider<bool>((ref) => false);

/// Call from error paths: records suspension and answers the mapped failure.
AppFailure reportFailure(WidgetRef ref, Object error) {
  final f = mapError(error);
  if (f.isFamilySuspended) {
    ref.read(familySuspendedProvider.notifier).state = true;
  }
  return f;
}

/// Semantics hint for a disabled write button while the family is suspended.
String? writeDisabledHint(BuildContext context, bool suspended) {
  if (!suspended) return null;
  final l10n = AppLocalizations.of(context);
  return l10n.err_family_suspended_hint;
}

/// Strips shown on top of every shell screen: offline, and view-only family.
class AppBanners extends ConsumerWidget {
  const AppBanners({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final offline = ref.watch(
      syncStateProvider.select((s) => s.status == SyncStatus.offline),
    );
    final suspended = ref.watch(familySuspendedProvider);
    if (!offline && !suspended) return const SizedBox.shrink();
    final l10n = AppLocalizations.of(context);
    return SafeArea(
      bottom: false,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (offline)
            BannerStrip(kind: BannerKind.warn, text: l10n.err_offline_banner),
          if (suspended)
            BannerStrip(
              kind: BannerKind.error,
              text: l10n.err_family_suspended,
            ),
        ],
      ),
    );
  }
}

/// Tells the user to fix the phone's date and time (`clock_drift`).
Future<void> showClockDriftDialog(BuildContext context, WidgetRef ref) {
  final l10n = AppLocalizations.of(context);
  return showDialog<void>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text(l10n.err_clock_title),
      content: Text(l10n.err_clock_drift, style: const TextStyle(fontSize: 18)),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(ctx).pop(),
          child: Text(l10n.err_close),
        ),
        TextButton(
          onPressed: () async {
            await ref.read(systemChannelProvider).openDateSettings();
            if (ctx.mounted) Navigator.of(ctx).pop();
          },
          child: Text(l10n.err_open_settings),
        ),
      ],
    ),
  );
}
