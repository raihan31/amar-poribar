import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/net/network_kind.dart';
import '../../settings/state/preferences_controller.dart';
import '../state/media_cache_provider.dart';

typedef ChatAttachmentBuilder = Widget Function(
  BuildContext context,
  File? file,
  bool downloading,
  bool needsDownload,
  int? bytes,
  VoidCallback onTap,
);

/// Checks local storage and downloads media when the user taps or allows Wi-Fi
/// prefetch. Downloaded media is only played in response to a tap.
class ChatMediaAttachment extends ConsumerStatefulWidget {
  const ChatMediaAttachment({
    required this.mediaId,
    required this.play,
    required this.builder,
    this.declaredBytes,
    super.key,
  });

  final String mediaId;
  final Future<void> Function(File) play;
  final ChatAttachmentBuilder builder;
  final int? declaredBytes;

  @override
  ConsumerState<ChatMediaAttachment> createState() =>
      _ChatMediaAttachmentState();
}

class _ChatMediaAttachmentState extends ConsumerState<ChatMediaAttachment> {
  File? _file;
  var _checked = false;
  var _downloading = false;
  var _failed = false;
  int? _size;

  @override
  void initState() {
    super.initState();
    unawaited(_prepare());
  }

  Future<void> _prepare() async {
    try {
      final cached = await ref.read(mediaCacheProvider).cached(widget.mediaId);
      if (!mounted) return;
      setState(() {
        _checked = true;
        if (cached != null) _file = cached;
      });
      if (_file != null || _downloading) return;
      await ref.read(preferencesProvider.notifier).loaded;
      if (!mounted) return;
      final network = await ref.read(networkStatusProvider).current();
      if (!mounted || _file != null || _downloading) return;
      if (network == NetworkKind.wifi &&
          ref.read(wifiMediaAutoDownloadProvider)) {
        await _download();
      } else if (network != NetworkKind.none && widget.declaredBytes == null) {
        final size = await ref.read(mediaCacheProvider).size(widget.mediaId);
        if (mounted) setState(() => _size = size);
      }
    } catch (_) {
      if (mounted) setState(() => _checked = true);
    }
  }

  Future<void> _download() async {
    if (_file != null || _downloading) return;
    setState(() {
      _downloading = true;
      _failed = false;
    });
    try {
      final file = await ref.read(mediaCacheProvider).fetch(widget.mediaId);
      if (mounted) setState(() => _file = file);
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    } finally {
      if (mounted) {
        setState(() {
          _checked = true;
          _downloading = false;
        });
      }
    }
  }

  Future<void> _activate() async {
    final file = _file;
    if (file == null) {
      await _download();
      return;
    }
    try {
      // Another download may have evicted this note while the chat was open.
      final cached = await ref.read(mediaCacheProvider).cached(widget.mediaId);
      if (cached == null) {
        if (!mounted) return;
        setState(() => _file = null);
        await _download();
        return;
      }
      if (!mounted) return;
      setState(() => _failed = false);
      await widget.play(cached);
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  @override
  Widget build(BuildContext context) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          widget.builder(
            context,
            _file,
            _downloading,
            _checked && _file == null && !_downloading,
            widget.declaredBytes ?? _size,
            () => unawaited(_activate()),
          ),
          if (_failed)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Text(context.l10n.chat_mediaPlaybackError),
            ),
        ],
      );
}
