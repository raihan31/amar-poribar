import 'dart:async';
import 'dart:io';

import 'package:amar_poribar/core/audio/voice_player.dart';
import 'package:amar_poribar/features/chat/data/media_cache.dart';

class FakeChatMediaCache implements MediaCache {
  FakeChatMediaCache({this.file});

  final download = Completer<File>();
  File? file;
  int requests = 0;

  @override
  Future<File?> cached(String mediaId) async => file;

  @override
  Future<File> fetch(String mediaId) async {
    requests++;
    return file = await download.future;
  }

  @override
  Future<int?> size(String mediaId) async => null;

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class FakeChatVoicePlayer implements VoicePlayer {
  final _states = StreamController<VoicePlaybackState>.broadcast();
  int playCount = 0;

  @override
  VoicePlaybackState state = const VoicePlaybackState();

  @override
  Stream<VoicePlaybackState> get stateStream => _states.stream;

  @override
  Duration get position => const Duration(seconds: 5);

  @override
  Stream<Duration> get positionStream => const Stream.empty();

  @override
  Future<void> playFile(File file) async {
    playCount++;
    state = VoicePlaybackState(source: file.uri, isPlaying: true);
    _states.add(state);
  }

  @override
  Future<void> pause() async {
    state = VoicePlaybackState(source: state.source);
    _states.add(state);
  }

  @override
  Future<void> dispose() => _states.close();

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
