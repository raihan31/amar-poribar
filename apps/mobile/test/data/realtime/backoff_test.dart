import 'dart:math';

import 'package:amar_poribar/data/realtime/backoff.dart';
import 'package:flutter_test/flutter_test.dart';

/// Returns the same `nextDouble` every time.
class _FixedRandom implements Random {
  _FixedRandom(this.value);
  final double value;
  @override
  double nextDouble() => value;
  @override
  int nextInt(int max) => 0;
  @override
  bool nextBool() => false;
}

void main() {
  test('no jitter low end is half of 1 s x 2^attempt', () {
    final r = _FixedRandom(0);
    expect(nextDelay(0, r), const Duration(milliseconds: 500));
    expect(nextDelay(1, r), const Duration(seconds: 1));
    expect(nextDelay(2, r), const Duration(seconds: 2));
    expect(nextDelay(3, r), const Duration(seconds: 4));
  });

  test('high end approaches the full delay', () {
    final r = _FixedRandom(0.999999);
    expect(nextDelay(0, r).inMilliseconds, closeTo(1000, 1));
    expect(nextDelay(1, r).inMilliseconds, closeTo(2000, 1));
    expect(nextDelay(2, r).inMilliseconds, closeTo(4000, 1));
  });

  test('capped at 30 s however many attempts', () {
    final hi = _FixedRandom(0.999999);
    final lo = _FixedRandom(0);
    for (final a in [5, 6, 10, 31, 64, 1000]) {
      expect(nextDelay(a, hi) <= const Duration(seconds: 30), isTrue);
      expect(nextDelay(a, lo), const Duration(seconds: 15));
    }
  });

  test('random jitter always stays within [0.5, 1] of the base', () {
    final r = Random(42);
    for (var a = 0; a < 12; a++) {
      final base = min(30000, 1000 * pow(2, a)).toInt();
      for (var i = 0; i < 50; i++) {
        final d = nextDelay(a, r).inMilliseconds;
        expect(d, greaterThanOrEqualTo(base ~/ 2));
        expect(d, lessThanOrEqualTo(base));
      }
    }
  });

  test('negative attempt is treated as the first', () {
    expect(nextDelay(-3, _FixedRandom(0)), const Duration(milliseconds: 500));
  });
}
