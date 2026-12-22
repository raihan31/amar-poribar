import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/rtc/signaling.dart';
import '../features/call/data/call_repository.dart';
import 'router.dart';

/// An incoming `call.invite` rings screen 5 (T-MOB-70); while this phone is already in a call
/// the invite is rejected at once (the caller sees "busy"). Watch it once from the app widget.
final callInviteWiringProvider = Provider<void>((ref) {
  final key = ref.watch(rootNavigatorKeyProvider);
  final sub = ref.watch(signalingProvider).signals.listen((s) {
    if (s is! CallInvite) return;
    unawaited(() async {
      final id = await ref.read(callRepositoryProvider).handleInvite(
            s,
            context: () => key.currentContext!,
          );
      if (id != null) unawaited(ref.read(routerProvider).push('/call/$id'));
    }());
  });
  ref.onDispose(() => unawaited(sub.cancel()));
});
