import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:http/http.dart' as http;

import '../../../data/api/api_providers.dart';
import '../../../presentation/providers/providers.dart';
import '../data/media_cache.dart';

final mediaCacheProvider = Provider<MediaCache>((ref) {
  final client = http.Client();
  ref.onDispose(client.close);
  return MediaCache(
    db: ref.watch(localStoreProvider).db,
    resolve: ref.watch(commsApiProvider).mediaDownload,
    client: client,
  );
});
