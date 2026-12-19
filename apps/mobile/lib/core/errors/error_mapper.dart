import 'dart:io';

import '../../data/api/api_exception.dart';
import '../../l10n/gen/app_localizations.dart';

/// How a failure is shown: picks the `ErrorView` icon and default next step.
enum FailureKind { offline, server, forbidden, notFound, quota, unknown }

/// A failure the UI can speak. [key] is the ARB key suffix (`err_<key>`).
class AppFailure {
  const AppFailure(this.kind, this.key, {this.code});
  final FailureKind kind;
  final String key;
  final String? code;

  bool get isFamilySuspended => key == 'family_suspended';
  bool get isClockDrift => key == 'clock_drift';

  String get arbKey => 'err_$key';
}

/// Every error code the app has a sentence for, with how it is shown.
const Map<String, FailureKind> knownErrorCodes = {
  'ai_quota': FailureKind.quota,
  'ai_unavailable': FailureKind.server,
  'plan_member_limit': FailureKind.quota,
  'plan_required': FailureKind.quota,
  'family_suspended': FailureKind.forbidden,
  'forbidden': FailureKind.forbidden,
  'not_found': FailureKind.notFound,
  'otp_invalid': FailureKind.unknown,
  'otp_expired': FailureKind.unknown,
  'otp_rate_limited': FailureKind.unknown,
  'duplicate_trx_id': FailureKind.unknown,
  'clock_drift': FailureKind.unknown,
  'nudge_rate_limited': FailureKind.quota,
};

/// Total: any thrown object becomes an [AppFailure]; unknown things say the plain default.
AppFailure mapError(Object? error) {
  if (error is AppFailure) return error;
  if (error is SocketException) {
    return const AppFailure(FailureKind.offline, 'offline');
  }
  if (error is ApiException) {
    final code = error.code;
    if (code != null && knownErrorCodes.containsKey(code)) {
      return AppFailure(knownErrorCodes[code]!, code, code: code);
    }
    switch (error.status) {
      case 0:
        return const AppFailure(FailureKind.offline, 'offline');
      case 403:
      case 423:
        return AppFailure(FailureKind.forbidden, 'forbidden', code: code);
      case 404:
        return AppFailure(FailureKind.notFound, 'not_found', code: code);
      case 429:
        return AppFailure(FailureKind.quota, 'quota', code: code);
    }
    if (error.status >= 500) {
      return AppFailure(FailureKind.server, 'server', code: code);
    }
  }
  return const AppFailure(FailureKind.unknown, 'unknown');
}

/// The localised one-sentence message with its next step.
String failureMessage(AppLocalizations l10n, AppFailure f) {
  switch (f.key) {
    case 'offline':
      return l10n.err_offline;
    case 'server':
      return l10n.err_server;
    case 'forbidden':
      return l10n.err_forbidden;
    case 'not_found':
      return l10n.err_not_found;
    case 'quota':
      return l10n.err_quota;
    case 'ai_quota':
      return l10n.err_ai_quota;
    case 'ai_unavailable':
      return l10n.err_ai_unavailable;
    case 'plan_member_limit':
      return l10n.err_plan_member_limit;
    case 'plan_required':
      return l10n.err_plan_required;
    case 'family_suspended':
      return l10n.err_family_suspended;
    case 'otp_invalid':
      return l10n.err_otp_invalid;
    case 'otp_expired':
      return l10n.err_otp_expired;
    case 'otp_rate_limited':
      return l10n.err_otp_rate_limited;
    case 'duplicate_trx_id':
      return l10n.err_duplicate_trx_id;
    case 'clock_drift':
      return l10n.err_clock_drift;
    case 'nudge_rate_limited':
      return l10n.err_nudge_rate_limited;
    default:
      return l10n.err_unknown;
  }
}
