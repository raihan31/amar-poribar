import 'dart:async';
import 'dart:io';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:just_audio/just_audio.dart';

final voicePlayerProvider = Provider<VoicePlayer>((ref) {
  final player = VoicePlayer();
  ref.onDispose(() => unawaited(player.dispose()));
  return player;
});

class VoicePlaybackState {
  const VoicePlaybackState({
    this.source,
    this.isPlaying = false,
    this.speed = 1,
    this.hasError = false,
  });

  final Uri? source;
  final bool isPlaying;
  final double speed;
  final bool hasError;
}

/// Owns the single audio output shared by all the voice-note bubbles.
class VoicePlayer {
  VoicePlayer({AudioPlayer? audioPlayer})
      : _audio = audioPlayer ?? AudioPlayer() {
    _subscription = _audio.playerStateStream.listen((value) {
      _playing =
          value.playing && value.processingState != ProcessingState.completed;
      _publish();
    });
  }

  final AudioPlayer _audio;
  final _events = StreamController<VoicePlaybackState>.broadcast();
  late final StreamSubscription<PlayerState> _subscription;
  Future<void> _commands = Future.value();
  Uri? _source;
  var _playing = false;
  var _speed = 1.0;
  var _failed = false;
  var _disposed = false;
  var _playback = 0;

  VoicePlaybackState get state => VoicePlaybackState(
        source: _source,
        isPlaying: _playing,
        speed: _speed,
        hasError: _failed,
      );

  Stream<VoicePlaybackState> get stateStream => _events.stream;
  Duration get position => _audio.position;
  Stream<Duration> get positionStream => _audio.positionStream;

  Future<void> playFile(File file) => playUri(file.uri);

  Future<void> playUri(Uri source) => _enqueue(() async {
        final playback = ++_playback;
        _failed = false;
        if (_source != source) {
          _source = null;
          await _audio.stop();
          await _audio.setUrl(source.toString());
          _source = source;
        } else if (_audio.processingState == ProcessingState.completed) {
          await _audio.seek(Duration.zero);
        }
        _publish();
        if (_disposed) return;
        unawaited(
          _audio.play().catchError((Object _) {
            if (playback == _playback) {
              _failed = true;
              _playing = false;
              _publish();
            }
          }),
        );
      });

  Future<void> pause() => _enqueue(_audio.pause);
  Future<void> seek(Duration position) => _enqueue(() => _audio.seek(position));

  Future<void> setSpeed(double speed) => _enqueue(() async {
        if (speed != 1 && speed != 1.5) {
          throw ArgumentError.value(speed, 'speed');
        }
        await _audio.setSpeed(speed);
        _speed = speed;
        _publish();
      });

  Future<void> _enqueue(Future<void> Function() apply) {
    final result = _commands.then((_) async {
      if (_disposed) return;
      await apply();
    });
    _commands =
        result.then<void>((_) {}, onError: (Object _, StackTrace __) {});
    return result;
  }

  void _publish() {
    if (!_disposed) _events.add(state);
  }

  Future<void> dispose() async {
    if (_disposed) return;
    _disposed = true;
    await _commands;
    await _subscription.cancel();
    await _audio.dispose();
    await _events.close();
  }
}
