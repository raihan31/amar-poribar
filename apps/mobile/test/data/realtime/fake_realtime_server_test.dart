import 'package:amar_poribar/data/auth/token_store.dart';
import 'package:amar_poribar/data/realtime/realtime_providers.dart';
import 'package:amar_poribar/presentation/providers/auth_provider.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/fake_realtime_server.dart';
import '../../helpers/pump_app.dart';

/// A minimal "screen" that shows the socket status and the last presence event.
class _PresenceProbe extends ConsumerStatefulWidget {
  const _PresenceProbe();
  @override
  ConsumerState<_PresenceProbe> createState() => _PresenceProbeState();
}

class _PresenceProbeState extends ConsumerState<_PresenceProbe> {
  String _last = '-';

  @override
  void initState() {
    super.initState();
    final client = ref.read(realtimeClientProvider);
    client.events.listen((e) {
      if (e is PresenceEvent && mounted) {
        setState(() => _last = '${e.userId}:${e.online ? 'অনলাইন' : 'অফলাইন'}');
      }
    });
    client.connect();
  }

  @override
  Widget build(BuildContext context) {
    final status = ref.watch(realtimeStatusProvider).valueOrNull;
    return Scaffold(
      body: Column(
        children: [Text('status:${status?.name}'), Text(_last)],
      ),
    );
  }
}

void main() {
  testWidgets('FakeRealtimeServer drives a screen test through pumpApp',
      (t) async {
    final server = FakeRealtimeServer();
    await pumpApp(
      t,
      const _PresenceProbe(),
      overrides: [
        ...realtimeFakes(server),
        tokenStoreProvider.overrideWithValue(
          MemoryTokenStore(
            Tokens(
              access: 'acc',
              refresh: 'ref',
              accessExpiresAt: DateTime.now().add(const Duration(hours: 1)),
            ),
          ),
        ),
      ],
    );
    await t.pump();
    await t.pump();
    expect(find.text('status:online'), findsOneWidget);
    expect(server.framesOfType('auth').single['deviceId'], 'test-device');

    server.serverSend({'t': 'presence', 'userId': 'u2', 'online': true});
    await t.pump(); // delivers the frame
    await t.pump(); // draws it
    expect(find.text('u2:অনলাইন'), findsOneWidget);

    server.serverSend({'t': 'presence', 'userId': 'u2', 'online': false});
    await t.pump();
    await t.pump();
    expect(find.text('u2:অফলাইন'), findsOneWidget);

    await t.pumpWidget(const SizedBox()); // disposes the client and its timers
  });

  testWidgets('default fakes never open a real socket', (t) async {
    await pumpApp(t, const _PresenceProbe());
    await t.pump();
    // No access token in the default token store: stays offline, no dialling.
    expect(find.text('status:offline'), findsOneWidget);
    await t.pumpWidget(const SizedBox());
  });
}
