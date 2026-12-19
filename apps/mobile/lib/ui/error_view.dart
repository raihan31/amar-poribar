import 'package:flutter/material.dart';

import '../core/errors/error_mapper.dart';
import '../core/theme/tokens.dart';
import '../l10n/gen/app_localizations.dart';
import 'big_button.dart';

/// One plain sentence and one next step for a failed screen or list.
class ErrorView extends StatelessWidget {
  const ErrorView({
    super.key,
    required this.kind,
    this.onRetry,
    this.message,
    this.failure,
  });

  /// Builds the view for a thrown object through the mapper.
  factory ErrorView.from(Object error, {Key? key, VoidCallback? onRetry}) {
    final f = mapError(error);
    return ErrorView(key: key, kind: f.kind, onRetry: onRetry, failure: f);
  }

  final FailureKind kind;
  final VoidCallback? onRetry;
  final String? message;
  final AppFailure? failure;

  static IconData iconFor(FailureKind k) => switch (k) {
        FailureKind.offline => Icons.wifi_off,
        FailureKind.server => Icons.cloud_off,
        FailureKind.forbidden => Icons.lock_outline,
        FailureKind.notFound => Icons.search_off,
        FailureKind.quota => Icons.hourglass_bottom,
        FailureKind.unknown => Icons.error_outline,
      };

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final f = failure ?? AppFailure(kind, _defaultKey(kind));
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(iconFor(kind), size: 64, color: AppTokens.muted),
            const SizedBox(height: 16),
            Semantics(
              liveRegion: true,
              child: Text(
                message ?? failureMessage(l10n, f),
                textAlign: TextAlign.center,
                style: const TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w600,
                  color: AppTokens.ink,
                ),
              ),
            ),
            if (onRetry != null) ...[
              const SizedBox(height: 20),
              BigButton(label: l10n.err_retry, onPressed: onRetry),
            ],
          ],
        ),
      ),
    );
  }

  static String _defaultKey(FailureKind k) => switch (k) {
        FailureKind.offline => 'offline',
        FailureKind.server => 'server',
        FailureKind.forbidden => 'forbidden',
        FailureKind.notFound => 'not_found',
        FailureKind.quota => 'quota',
        FailureKind.unknown => 'unknown',
      };
}
