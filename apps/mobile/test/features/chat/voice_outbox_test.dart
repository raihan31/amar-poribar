import 'dart:async';
import 'dart:io';

import 'package:amar_poribar/data/api/api_transport.dart';
import 'package:amar_poribar/data/api/comms_api.dart';
import 'package:amar_poribar/data/database/database.dart';
import 'package:amar_poribar/data/realtime/frames.dart';
import 'package:amar_poribar/features/chat/data/chat_repository.dart';
import 'package:amar_poribar/features/chat/data/local_chat_repository.dart';
import 'package:amar_poribar/features/chat/data/media_uploader.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class _Offline extends ApiTransport {
  _Offline()
      : super(MockClient((_) async => http.Response('', 500)), 'http://x');
}

/// T-MOB-45 done-when: a recorded note is a voice bubble for the sender at once, waits in the
/// outbox offline, and its file goes after the confirm.
void main() {
  late AppDatabase db;
  late FakeMediaUploader uploader;
  late StreamController<RealtimeEvent> events;
  late LocalChatRepository repo;
  late Directory dir;
  late File file;

  setUp(() async {
    db = AppDatabase.memory();
    uploader = FakeMediaUploader(failures: 1);
    events = StreamController<RealtimeEvent>.broadcast(sync: true);
    dir = Directory.systemTemp.createTempSync('voice-outbox');
    file = File('${dir.path}/n.m4a')..writeAsBytesSync([1, 2, 3]);
    repo = LocalChatRepository(
      db,
      CommsApi(_Offline()),
      events: events.stream,
      myUserId: () async => 'u-me',
      familyId: 'f1',
      newId: () => 'client-1',
      retryTimer: (d, run) => Timer(const Duration(days: 1), run),
      uploader: uploader,
    );
    await db.into(db.conversations).insert(
          ConversationsCompanion.insert(
            id: 'c1',
            familyId: 'f1',
            kind: 'group',
            title: 'সবাই',
          ),
        );
  });

  tearDown(() async {
    repo.dispose();
    await events.close();
    await db.close();
    dir.deleteSync(recursive: true);
  });

  test('queued as a sending voice bubble, kept while offline, sent later',
      () async {
    final id = await repo.sendVoice('c1', file, 12000);
    await repo.outboxIdle;

    final m = (await repo.watchMessages('c1').first).single;
    expect(m.id, id);
    expect(m.kind, 'voice');
    expect(m.durationMs, 12000);
    expect(m.receipt, ChatReceipt.sending);
    final row = (await db.select(db.outboxMessages).get()).single;
    expect(row.kind, 'voice');
    expect(row.localMediaPath, file.path);
    expect(file.existsSync(), isTrue); // the first attempt failed: still needed

    await repo.flushOutbox(); // network back
    expect(uploader.calls, ['upload c1 client-1', 'upload c1 client-1']);
    expect(await db.select(db.outboxMessages).get(), isEmpty);
    expect(file.existsSync(), isFalse); // deleted after the confirm
    final sent = (await repo.watchMessages('c1').first).single;
    expect(sent.mediaId, 'media-client-1');
    expect(sent.receipt, isNot(ChatReceipt.sending));
  });
}
