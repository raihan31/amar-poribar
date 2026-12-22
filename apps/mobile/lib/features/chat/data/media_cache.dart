import 'dart:convert';
import 'dart:io';

import 'package:drift/drift.dart';
import 'package:http/http.dart' as http;
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

import '../../../data/database/database.dart';
import '../../../domain/models/api/comms.dart' show MediaDownload;

typedef MediaUrlSource = Future<MediaDownload> Function(String mediaId);

/// Stores downloaded bytes under the app's support directory. Signed URLs
/// are used only for the current download and are never persisted.
class MediaCache {
  MediaCache({
    required this.db,
    required this.resolve,
    required this.client,
    this.maxBytes = 200 * 1024 * 1024,
    Future<Directory> Function()? directory,
    DateTime Function()? now,
  })  : _directory = directory ?? _mediaDirectory,
        _now = now ?? DateTime.now;

  final AppDatabase db;
  final MediaUrlSource resolve;
  final http.Client client;
  final int maxBytes;
  final Future<Directory> Function() _directory;
  final DateTime Function() _now;
  final _downloads = <String, Future<File>>{};

  static Future<Directory> _mediaDirectory() async {
    final support = await getApplicationSupportDirectory();
    return Directory(p.join(support.path, 'media'));
  }

  Future<File?> cached(String mediaId) async {
    final row = await (db.select(db.mediaCache)
          ..where((entry) => entry.mediaId.equals(mediaId)))
        .getSingleOrNull();
    if (row == null) return null;
    final file = File(row.localPath);
    if (!await file.exists()) {
      await _removeIndex(mediaId);
      return null;
    }
    await (db.update(db.mediaCache)
          ..where((entry) => entry.mediaId.equals(mediaId)))
        .write(MediaCacheCompanion(lastAccess: Value(_accessTime())));
    return file;
  }

  Future<int?> size(String mediaId) async => (await resolve(mediaId)).bytes;

  Future<File> fetch(String mediaId) => _downloads.putIfAbsent(
        mediaId,
        () => _fetch(mediaId).whenComplete(() {
          _downloads.remove(mediaId);
        }),
      );

  Future<File> _fetch(String mediaId) async {
    final existing = await cached(mediaId);
    if (existing != null) return existing;

    for (var attempt = 0; attempt < 2; attempt++) {
      final download = await resolve(mediaId);
      if (!download.expiresAt.isAfter(_now())) continue;
      final response = await client.send(http.Request('GET', download.url));
      if (response.statusCode == 403 && attempt == 0) {
        await response.stream.drain<void>();
        continue;
      }
      if (response.statusCode != 200) {
        await response.stream.drain<void>();
        throw HttpException('Media download returned ${response.statusCode}');
      }
      return _save(mediaId, download.contentType, response);
    }
    throw const HttpException('The media download URL expired');
  }

  Future<File> _save(
    String mediaId,
    String? contentType,
    http.StreamedResponse response,
  ) async {
    final directory = await (await _directory()).create(recursive: true);
    final temporaryDirectory = await directory.createTemp('download-');
    final temporary = File(p.join(temporaryDirectory.path, 'partial'));
    try {
      var bytes = 0;
      final sink = temporary.openWrite();
      try {
        await sink.addStream(
          response.stream.map((chunk) {
            bytes += chunk.length;
            if (bytes > maxBytes) {
              throw const FileSystemException('Media exceeds the cache size');
            }
            return chunk;
          }),
        );
      } finally {
        await sink.close();
      }
      final name = base64Url.encode(utf8.encode(mediaId)).replaceAll('=', '');
      final extension =
          _extension(contentType ?? response.headers['content-type']);
      final target = await temporary.rename(
        p.join(directory.path, '$name$extension'),
      );
      try {
        await db.transaction(() async {
          await db.into(db.mediaCache).insertOnConflictUpdate(
                MediaCacheCompanion.insert(
                  mediaId: mediaId,
                  localPath: target.path,
                  bytes: bytes,
                  lastAccess: _accessTime(),
                ),
              );
          await _evict(mediaId);
        });
      } catch (_) {
        if (await target.exists()) await target.delete();
        rethrow;
      }
      return target;
    } finally {
      await temporaryDirectory.delete(recursive: true);
    }
  }

  Future<void> _evict(String retainedId) async {
    final entries = await (db.select(db.mediaCache)
          ..orderBy([(entry) => OrderingTerm.asc(entry.lastAccess)]))
        .get();
    var bytes = entries.fold(0, (total, entry) => total + entry.bytes);
    for (final entry in entries) {
      if (bytes <= maxBytes) break;
      if (entry.mediaId == retainedId) continue;
      final file = File(entry.localPath);
      if (await file.exists()) await file.delete();
      await _removeIndex(entry.mediaId);
      bytes -= entry.bytes;
    }
  }

  Future<void> _removeIndex(String mediaId) async {
    await (db.delete(db.mediaCache)
          ..where((entry) => entry.mediaId.equals(mediaId)))
        .go();
  }

  String _accessTime() => _now().toUtc().toIso8601String();
}

String _extension(String? type) => switch (type?.split(';').first.trim()) {
      'audio/aac' => '.aac',
      'audio/mp4' => '.m4a',
      'audio/mpeg' => '.mp3',
      'audio/ogg' => '.ogg',
      'audio/webm' => '.webm',
      'video/mp4' => '.mp4',
      'video/webm' => '.webm',
      'image/jpeg' => '.jpg',
      'image/png' => '.png',
      _ => '',
    };
