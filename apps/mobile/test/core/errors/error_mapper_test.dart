import 'dart:convert';
import 'dart:io';

import 'package:amar_poribar/core/errors/error_mapper.dart';
import 'package:amar_poribar/data/api/api_exception.dart';
import 'package:amar_poribar/l10n/gen/app_localizations.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

const _codes = [
  'ai_quota',
  'ai_unavailable',
  'plan_member_limit',
  'plan_required',
  'family_suspended',
  'forbidden',
  'not_found',
  'otp_invalid',
  'otp_expired',
  'otp_rate_limited',
  'duplicate_trx_id',
  'clock_drift',
  'nudge_rate_limited',
];

Map<String, dynamic> _arb(String lang) =>
    jsonDecode(File('lib/l10n/app_$lang.arb').readAsStringSync())
        as Map<String, dynamic>;

void main() {
  test('every covered code maps to an err_ key present in both ARB files', () {
    final bn = _arb('bn');
    final en = _arb('en');
    for (final c in _codes) {
      final f = mapError(ApiException(400, 'x', code: c));
      expect(f.key, c);
      expect(bn.containsKey(f.arbKey), isTrue, reason: '$c in bn');
      expect(en.containsKey(f.arbKey), isTrue, reason: '$c in en');
    }
    for (final k in ['offline', 'server', 'forbidden', 'not_found', 'quota']) {
      expect(bn.containsKey('err_$k'), isTrue);
      expect(en.containsKey('err_$k'), isTrue);
    }
  });

  test('every code has its own sentence in Bangla and English', () {
    for (final lang in ['bn', 'en']) {
      final l = lookupAppLocalizations(Locale(lang));
      final seen = <String>{};
      for (final c in _codes) {
        final m = failureMessage(l, mapError(ApiException(400, 'x', code: c)));
        expect(m, isNotEmpty);
        expect(m, isNot(l.err_unknown), reason: c);
        seen.add(m);
      }
      expect(seen.length, _codes.length);
    }
  });

  test('transport and status fallbacks', () {
    expect(mapError(const SocketException('x')).kind, FailureKind.offline);
    expect(mapError(ApiException(0, 'x')).kind, FailureKind.offline);
    expect(mapError(ApiException(503, 'x')).kind, FailureKind.server);
    expect(mapError(ApiException(404, 'x')).kind, FailureKind.notFound);
    expect(mapError(ApiException(403, 'x')).kind, FailureKind.forbidden);
    expect(mapError(ApiException(429, 'x')).kind, FailureKind.quota);
  });

  test('total: anything else gets the plain default sentence', () {
    final l = lookupAppLocalizations(const Locale('bn'));
    for (final e in [null, 'boom', StateError('x'), ApiException(418, 'x')]) {
      expect(
        failureMessage(l, mapError(e)),
        'কিছু একটা ভুল হয়েছে। আবার চেষ্টা করুন।',
      );
    }
  });

  test('family_suspended and clock_drift are flagged', () {
    expect(
      mapError(ApiException(423, 'x', code: 'family_suspended'))
          .isFamilySuspended,
      isTrue,
    );
    expect(
      mapError(ApiException(400, 'x', code: 'clock_drift')).isClockDrift,
      isTrue,
    );
    final l = lookupAppLocalizations(const Locale('bn'));
    expect(l.err_family_suspended, 'এই পরিবারের হিসাব এখন শুধু দেখা যাবে।');
  });
}
