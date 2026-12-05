import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:video_player/video_player.dart';

import '../../../core/l10n/l10n_x.dart';

Future<void> showCachedVideoPlayer(BuildContext context, File file) =>
    showDialog<void>(
      context: context,
      builder: (_) => _CachedVideoPlayer(file: file),
    );

class _CachedVideoPlayer extends StatefulWidget {
  const _CachedVideoPlayer({required this.file});

  final File file;

  @override
  State<_CachedVideoPlayer> createState() => _CachedVideoPlayerState();
}

class _CachedVideoPlayerState extends State<_CachedVideoPlayer> {
  late final VideoPlayerController _player;
  var _failed = false;

  @override
  void initState() {
    super.initState();
    _player = VideoPlayerController.file(widget.file);
    unawaited(_start());
  }

  Future<void> _start() async {
    try {
      await _player.initialize();
      if (mounted) await _player.play();
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  @override
  void dispose() {
    unawaited(_player.dispose());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return AlertDialog(
      title: Text(l10n.chat_playVideo),
      content: ValueListenableBuilder<VideoPlayerValue>(
        valueListenable: _player,
        builder: (context, value, _) {
          if (_failed || value.hasError) {
            return Text(l10n.chat_mediaPlaybackError);
          }
          if (!value.isInitialized) {
            return const Center(
              heightFactor: 1,
              child: CircularProgressIndicator(),
            );
          }
          return SizedBox(
            width: 360,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                ConstrainedBox(
                  constraints: BoxConstraints(
                    maxHeight: MediaQuery.sizeOf(context).height * 0.55,
                  ),
                  child: AspectRatio(
                    aspectRatio: value.aspectRatio,
                    child: VideoPlayer(_player),
                  ),
                ),
                VideoProgressIndicator(_player, allowScrubbing: true),
                IconButton(
                  tooltip: value.isPlaying
                      ? l10n.chat_pauseMedia
                      : l10n.chat_playVideo,
                  onPressed: () async {
                    try {
                      if (_player.value.isPlaying) {
                        await _player.pause();
                      } else {
                        await _player.play();
                      }
                    } catch (_) {
                      if (mounted) setState(() => _failed = true);
                    }
                  },
                  icon: Icon(value.isPlaying ? Icons.pause : Icons.play_arrow),
                ),
              ],
            ),
          );
        },
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: Text(MaterialLocalizations.of(context).closeButtonLabel),
        ),
      ],
    );
  }
}
