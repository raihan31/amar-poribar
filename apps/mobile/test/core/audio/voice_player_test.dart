import 'dart:async';
import 'dart:io';

import 'package:amar_poribar/core/audio/voice_player.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:just_audio/just_audio.dart';

class _Audio implements AudioPlayer {
  final calls = <String>[];
  final _states = StreamController<PlayerState>.broadcast(sync: true);

  @override
  Stream<PlayerState> get playerStateStream => _states.stream;

  @override
  ProcessingState processingState = ProcessingState.idle;

  void _report(bool playing, ProcessingState value) {
    processingState = value;
    _states.add(PlayerState(playing, value));
  }

  @override
  Future<Duration?> setUrl(
    String url, {
    Map<String, String>? headers,
    Duration? initialPosition,
    bool preload = true,
    dynamic tag,
  }) async {
    calls.add('load:$url');
    _report(false, ProcessingState.ready);
    return const Duration(seconds: 18);
  }

  @override
  Future<void> play() async {
    calls.add('play');
    _report(true, ProcessingState.ready);
  }

  @override
  Future<void> pause() async {
    calls.add('pause');
    _report(false, ProcessingState.ready);
  }

  @override
  Future<void> stop() async {
    calls.add('stop');
    _report(false, ProcessingState.idle);
  }

  @override
  Future<void> seek(Duration? position, {int? index}) async {
    calls.add('seek:${position?.inMilliseconds}');
  }

  @override
  Future<void> setSpeed(double speed) async => calls.add('speed:$speed');

  @override
  Future<void> dispose() => _states.close();

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  late _Audio engine;
  late VoicePlayer voice;

  setUp(() {
    engine = _Audio();
    voice = VoicePlayer(audioPlayer: engine);
  });
  tearDown(() => voice.dispose());

  test('stops the previous note before playing the next one', () async {
    final first = File('first.m4a');
    final next = File('next.m4a');
    await Future.wait([voice.playFile(first), voice.playFile(next)]);

    expect(engine.calls, [
      'stop',
      'load:${first.uri}',
      'play',
      'stop',
      'load:${next.uri}',
      'play',
    ]);
    expect(voice.state.source, next.uri);
    expect(voice.state.isPlaying, isTrue);
  });

  test('supports 1× and 1.5× speed, pause and seek', () async {
    await voice.playFile(File('note.m4a'));
    await expectLater(voice.setSpeed(2), throwsArgumentError);
    await voice.setSpeed(1.5);
    expect(voice.state.speed, 1.5);
    await voice.seek(const Duration(seconds: 3));
    await voice.pause();
    expect(voice.state.isPlaying, isFalse);
    await voice.setSpeed(1);

    expect(voice.state.speed, 1);
    expect(
      engine.calls.skip(3),
      ['speed:1.5', 'seek:3000', 'pause', 'speed:1.0'],
    );
  });
}
