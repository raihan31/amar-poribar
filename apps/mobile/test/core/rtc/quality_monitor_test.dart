import 'package:amar_poribar/core/rtc/quality_monitor.dart';
import 'package:amar_poribar/l10n/gen/app_localizations_bn.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart' show StatsReport;

final t0 = DateTime.utc(2026, 1, 1, 12);

/// Feeds one sample every 2 s from [from] (seconds) for [seconds] at [loss] %.
int feed(
  QualityMonitor m, {
  required int from,
  required int seconds,
  required double loss,
}) {
  var t = from;
  for (; t < from + seconds; t += 2) {
    m.add(
      StatsSample(
        at: t0.add(Duration(seconds: t + 2)),
        packetLossPercent: loss,
      ),
    );
  }
  return t;
}

void main() {
  group('QualityMonitor', () {
    test('starts at 360p with a good label', () {
      final m = QualityMonitor();
      expect(
        m.current,
        const CallQuality(level: QualityLevel.good, mode: CallMode.video360),
      );
    });

    test('AC-34: loss 20% for 5 s drops to audio-only and reports the change',
        () async {
      final modes = <CallMode>[];
      final m = QualityMonitor(onMode: modes.add);
      final emitted = <CallQuality>[];
      m.quality.listen(emitted.add);

      // 4 s of 20 % loss is not enough.
      feed(m, from: 0, seconds: 4, loss: 20);
      expect(m.mode, CallMode.video360);
      expect(m.current.level, QualityLevel.weak);

      // At 6 s the loss has lasted more than 5 s.
      feed(m, from: 4, seconds: 2, loss: 20);
      expect(m.mode, CallMode.audioOnly);
      expect(m.current.audioOnly, isTrue);
      await Future<void>.delayed(Duration.zero);
      expect(modes, [CallMode.audioOnly]);
      expect(
        emitted.last,
        const CallQuality(
          level: QualityLevel.weak,
          mode: CallMode.audioOnly,
        ),
      );
    });

    test('AC-34: recovers one level per 15 s of loss under 3%', () {
      final m = QualityMonitor();
      var t = feed(m, from: 0, seconds: 6, loss: 20);
      expect(m.mode, CallMode.audioOnly);

      t = feed(m, from: t, seconds: 12, loss: 1);
      expect(m.mode, CallMode.audioOnly, reason: '12 s is not 15 s');
      t = feed(m, from: t, seconds: 4, loss: 1);
      expect(m.mode, CallMode.video240);
      expect(m.current.level, QualityLevel.good);

      // The next step needs another full 15 s.
      t = feed(m, from: t, seconds: 14, loss: 1);
      expect(m.mode, CallMode.video240);
      feed(m, from: t, seconds: 2, loss: 1);
      expect(m.mode, CallMode.video360);
    });

    test('loss between 8% and 15% for 5 s drops to 240p only', () {
      final m = QualityMonitor();
      feed(m, from: 0, seconds: 20, loss: 10);
      expect(m.mode, CallMode.video240);
    });

    test('a short spike does not degrade', () {
      final m = QualityMonitor();
      var t = feed(m, from: 0, seconds: 4, loss: 30);
      t = feed(m, from: t, seconds: 2, loss: 0);
      feed(m, from: t, seconds: 4, loss: 30);
      expect(m.mode, CallMode.video360);
    });

    test('loss between 3% and 8% neither degrades nor recovers', () {
      final m = QualityMonitor();
      var t = feed(m, from: 0, seconds: 6, loss: 10);
      expect(m.mode, CallMode.video240);
      feed(m, from: t, seconds: 60, loss: 4);
      expect(m.mode, CallMode.video240);
      expect(m.current.level, QualityLevel.good);
    });

    test('without a camera it stays audio-only', () {
      final m = QualityMonitor(video: false);
      feed(m, from: 0, seconds: 60, loss: 0);
      expect(m.mode, CallMode.audioOnly);
    });

    test('label is none while disconnected', () {
      final m = QualityMonitor();
      m.connection(connected: false);
      expect(m.current.level, QualityLevel.none);
      m.connection(connected: true);
      expect(m.current.level, QualityLevel.good);
    });

    test('Bangla labels', () {
      final l = AppLocalizationsBn();
      expect(
        const CallQuality(level: QualityLevel.good, mode: CallMode.video360)
            .label(l),
        'ভালো সংযোগ',
      );
      expect(
        const CallQuality(level: QualityLevel.weak, mode: CallMode.video240)
            .label(l),
        'দুর্বল সংযোগ',
      );
      expect(
        const CallQuality(level: QualityLevel.none, mode: CallMode.audioOnly)
            .label(l),
        'সংযোগ নেই',
      );
      expect(
        const CallQuality(level: QualityLevel.weak, mode: CallMode.audioOnly)
            .label(l),
        'শুধু কথা চলছে',
      );
    });
  });

  group('StatsSampler', () {
    test('computes loss, rtt and outbound bitrate from two reports', () {
      var now = t0;
      final s = StatsSampler(clock: () => now);
      List<StatsReport> reports(int recv, int lost, int bytes) => [
            StatsReport(
              'in',
              'inbound-rtp',
              0,
              {'packetsReceived': recv, 'packetsLost': lost},
            ),
            StatsReport('out', 'outbound-rtp', 0, {'bytesSent': bytes}),
            StatsReport(
              'cp',
              'candidate-pair',
              0,
              {'nominated': true, 'currentRoundTripTime': 0.12},
            ),
          ];
      expect(s.add(reports(100, 0, 1000)), isNull);
      now = t0.add(const Duration(seconds: 2));
      final sample = s.add(reports(180, 20, 101000))!;
      expect(sample.packetLossPercent, closeTo(20, 0.001));
      expect(sample.rttMs, closeTo(120, 0.001));
      expect(sample.outboundBitrate, closeTo(400000, 0.001));
      expect(sample.at, now);
    });

    test('uses the remote fraction lost when it is worse', () {
      var now = t0;
      final s = StatsSampler(clock: () => now);
      List<StatsReport> reports(int recv, double fraction) => [
            StatsReport(
              'in',
              'inbound-rtp',
              0,
              {'packetsReceived': recv, 'packetsLost': 0},
            ),
            StatsReport(
              'rin',
              'remote-inbound-rtp',
              0,
              {'fractionLost': fraction, 'roundTripTime': 0.3},
            ),
          ];
      s.add(reports(10, 0));
      now = t0.add(const Duration(seconds: 2));
      final sample = s.add(reports(100, 0.25))!;
      expect(sample.packetLossPercent, closeTo(25, 0.001));
      expect(sample.rttMs, closeTo(300, 0.001));
    });
  });
}
