import 'package:amar_poribar/data/realtime/frames.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('RealtimeEvent.parse (SRS §5.4 types)', () {
    test('nudge', () {
      final e = RealtimeEvent.parse({
        't': 'nudge',
        'id': 'e1',
        'ts': '2026-12-05T10:00:00Z',
        'nudgeId': 'n1',
        'from': 'u1',
        'phraseId': 'come_eat',
        'phrase': 'খেতে আসুন',
        'intensity': 'strong',
      })! as NudgeEvent;
      expect(e.id, 'e1');
      expect(e.ts, '2026-12-05T10:00:00Z');
      expect(e.nudgeId, 'n1');
      expect(e.from, 'u1');
      expect(e.phraseId, 'come_eat');
      expect(e.phrase, 'খেতে আসুন');
      expect(e.intensity, 'strong');
      expect(e.fromName, isNull);
      expect(e.quiet, isFalse);
    });

    test('nudge with from {id, name} and quiet (T-WEB-32 shape)', () {
      final e = RealtimeEvent.parse({
        't': 'nudge',
        'nudgeId': 'n2',
        'from': {'id': 'u1', 'name': 'আম্মু'},
        'phraseId': 'come_eat',
        'phrase': 'খেতে আসুন',
        'intensity': 'soft',
        'quiet': true,
      })! as NudgeEvent;
      expect(e.from, 'u1');
      expect(e.fromName, 'আম্মু');
      expect(e.quiet, isTrue);
      expect(
        RealtimeEvent.parse({
          't': 'nudge',
          'nudgeId': 'n3',
          'from': {'name': 'no id'},
          'phraseId': 'come_eat',
        }),
        isNull,
      );
    });

    test('nudge.state with reply', () {
      final e = RealtimeEvent.parse({
        't': 'nudge.state',
        'nudgeId': 'n1',
        'state': 'replied',
        'reply': 'আসছি',
      })! as NudgeStateEvent;
      expect(e.state, 'replied');
      expect(e.reply, 'আসছি');
    });

    test('msg carries the object under message; spread form is ignored', () {
      final nested = RealtimeEvent.parse({
        't': 'msg',
        'id': 'env',
        'message': {'id': 'm1', 'conversationId': 'c1', 'body': 'hi'},
      })! as MessageEvent;
      expect(nested.messageId, 'm1');
      expect(nested.conversationId, 'c1');
      expect(nested.id, 'env');
      expect(
        RealtimeEvent.parse({
          't': 'msg',
          'id': 'm2',
          'conversationId': 'c1',
          'kind': 'text',
        }),
        isNull,
      );
      expect(
        RealtimeEvent.parse({
          't': 'msg',
          'message': {'id': 'm3'},
        }),
        isNull,
      );
    });

    test('msg.receipt, msg.deleted, presence, typing', () {
      final r = RealtimeEvent.parse({
        't': 'msg.receipt',
        'conversationId': 'c1',
        'userId': 'u2',
        'upTo': 'm5',
      })! as ReceiptEvent;
      expect(r.upTo, 'm5');
      final d = RealtimeEvent.parse({'t': 'msg.deleted', 'messageId': 'm5'})!
          as MessageDeletedEvent;
      expect(d.messageId, 'm5');
      expect(d.conversationId, isNull);
      final d2 = RealtimeEvent.parse({
        't': 'msg.deleted',
        'messageId': 'm6',
        'conversationId': 'c1',
      })! as MessageDeletedEvent;
      expect(d2.conversationId, 'c1');
      final p = RealtimeEvent.parse({
        't': 'presence',
        'userId': 'u2',
        'online': false,
      })! as PresenceEvent;
      expect(p.online, isFalse);
      final ty = RealtimeEvent.parse({
        't': 'typing',
        'conversationId': 'c1',
        'userId': 'u2',
      })! as TypingEvent;
      expect(ty.userId, 'u2');
    });

    test('inbox and shopping.item', () {
      final i = RealtimeEvent.parse({
        't': 'inbox',
        'item': {'id': 'n1', 'kind': 'nudge'},
      })! as InboxEvent;
      expect(i.item['kind'], 'nudge');
      final s = RealtimeEvent.parse({
        't': 'shopping.item',
        'listId': 'l1',
        'item': {'id': 'i1'},
        'op': 'delete',
      })! as ShoppingItemEvent;
      expect(s.listId, 'l1');
      expect(s.op, 'delete');
      // Web/server shape: only `item`, list id and tombstone inside it.
      final w = RealtimeEvent.parse({
        't': 'shopping.item',
        'id': 'env',
        'item': {
          'id': 'i2',
          'listId': 'l2',
          'deletedAt': '2026-12-05T10:00:00Z',
        },
      })! as ShoppingItemEvent;
      expect(w.listId, 'l2');
      expect(w.item['id'], 'i2');
      expect(w.op, 'delete');
      expect(
        RealtimeEvent.parse({'t': 'inbox', 'id': 'n1', 'kind': 'nudge'}),
        isNull,
      );
      expect(
        RealtimeEvent.parse({'t': 'shopping.item', 'listId': 'l1'}),
        isNull,
      );
    });

    test('every call.* type becomes a CallSignalEvent', () {
      for (final t in callSignalTypes) {
        final e = RealtimeEvent.parse({
          't': t,
          'id': 'x',
          'callId': 'k1',
          'sdp': 'v=0',
        })! as CallSignalEvent;
        expect(e.type, t);
        expect(e.payload['callId'], 'k1');
        expect(e.payload.containsKey('t'), isFalse);
      }
    });

    test('ack, err, pong', () {
      expect(
        (RealtimeEvent.parse({'t': 'ack', 'id': 'a1'})! as AckEvent).id,
        'a1',
      );
      final err = RealtimeEvent.parse({
        't': 'err',
        'id': 'a1',
        'code': 'rate_limited',
        'message': 'slow down',
      })! as ErrEvent;
      expect(err.code, 'rate_limited');
      expect(err.message, 'slow down');
      expect(RealtimeEvent.parse({'t': 'pong'}), isA<PongEvent>());
      expect(RealtimeEvent.parse({'t': 'ack'}), isNull);
    });

    test('unknown, missing or malformed types are ignored', () {
      expect(RealtimeEvent.parse({'t': 'call.unknown'}), isNull);
      expect(RealtimeEvent.parse({'t': 'future.feature', 'a': 1}), isNull);
      expect(RealtimeEvent.parse({'no': 't'}), isNull);
      expect(RealtimeEvent.parse({'t': 42}), isNull);
      expect(RealtimeEvent.parse({'t': 'presence', 'userId': 'u'}), isNull);
      expect(RealtimeEvent.parse({'t': 'nudge', 'nudgeId': 'n'}), isNull);
    });
  });

  group('ClientFrame', () {
    test('auth', () {
      expect(
        ClientFrame.auth(token: 'a', deviceId: 'd', familyId: 'f')
            .toJson(id: '1'),
        {
          't': 'auth',
          'id': '1',
          'token': 'a',
          'deviceId': 'd',
          'familyId': 'f',
        },
      );
    });

    test('auth.refresh, ping, typing, msg.read, presence.hide', () {
      expect(
        ClientFrame.authRefresh('b').toJson(),
        {'t': 'auth.refresh', 'token': 'b'},
      );
      expect(ClientFrame.ping().toJson(), {'t': 'ping'});
      expect(
        ClientFrame.typing('c1').toJson(),
        {'t': 'typing', 'conversationId': 'c1'},
      );
      expect(
        ClientFrame.msgRead('c1', 'm1').toJson(),
        {'t': 'msg.read', 'conversationId': 'c1', 'upTo': 'm1'},
      );
      expect(
        ClientFrame.presenceHide(hidden: false).toJson(),
        {'t': 'presence.hide', 'hidden': false},
      );
    });

    test('callSignal accepts only call.* types', () {
      expect(
        ClientFrame.callSignal('call.ice', {'candidate': 'c'}).toJson(),
        {'t': 'call.ice', 'candidate': 'c'},
      );
      expect(
        () => ClientFrame.callSignal('msg.read', const {}),
        throwsArgumentError,
      );
    });

    test('ping and typing are not acknowledged; the rest are', () {
      expect(ClientFrame.ping().expectsAck, isFalse);
      expect(ClientFrame.typing('c').expectsAck, isFalse);
      expect(ClientFrame.msgRead('c', 'm').expectsAck, isTrue);
      expect(ClientFrame.presenceHide().expectsAck, isTrue);
      expect(ClientFrame.callSignal('call.end', const {}).expectsAck, isTrue);
    });
  });
}
