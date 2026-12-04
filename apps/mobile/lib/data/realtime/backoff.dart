import 'dart:math';

/// The longest wait between two reconnect attempts.
const maxReconnectDelay = Duration(seconds: 30);

/// Wait before reconnect attempt [attempt] (0 = first retry):
/// `min(30 s, 1 s × 2^attempt) × (0.5 + r.nextDouble() / 2)`, so the delays grow 1, 2, 4 … s
/// with up to half of each taken off at random to spread reconnecting phones.
Duration nextDelay(int attempt, Random r) {
  final a = attempt < 0 ? 0 : attempt;
  // 2^5 s already passes the cap; avoid huge shifts.
  final baseMs = a >= 5
      ? maxReconnectDelay.inMilliseconds
      : min(maxReconnectDelay.inMilliseconds, 1000 << a);
  final factor = 0.5 + r.nextDouble() / 2;
  return Duration(milliseconds: (baseMs * factor).round());
}
