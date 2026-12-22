import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/l10n/locale_controller.dart';
import '../core/theme/app_theme.dart';
import '../core/theme/ui_scale.dart';
import '../data/realtime/realtime_providers.dart';
import '../features/budgets/state/budget_providers.dart';
import '../features/presence/state/presence_provider.dart';
import '../features/settings/state/preferences_controller.dart';
import '../features/settings/state/ui_mode.dart';
import '../features/voice/state/voice_capability_provider.dart';
import '../l10n/gen/app_localizations.dart';
import 'buzz_wiring.dart';
import 'call_wiring.dart';
import 'push_wiring.dart';
import 'router.dart';
import 'sync_wiring.dart';

class AmarPoribarApp extends ConsumerWidget {
  const AmarPoribarApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // Probe speech support once at start (FR-VOICE-07).
    ref.watch(voiceCapabilityProvider);
    final scale = ref.watch(uiScaleProvider);
    ref.watch(preferencesProvider); // loads the saved preferences
    ref.watch(pushWiringProvider); // channels, device registration, tap routing
    ref.watch(spokenAlertWiringProvider); // spoken budget alerts (FR-BUD-02)
    // The realtime socket: open while signed in and in the foreground (T-MOB-36).
    ref.watch(realtimeLifecycleProvider);
    // Background sync: start, resume, reconnect, after writes, every 15 min (T-MOB-48).
    ref.watch(syncWiringProvider);
    // `presence.hide` when the preference changes (FR-PRES-02).
    ref.watch(presenceHideWiringProvider);
    // A buzz while the app is open vibrates and opens screen 6 (T-MOB-42).
    ref.watch(foregroundBuzzWiringProvider);
    // An incoming call rings screen 5 (T-MOB-70).
    ref.watch(callInviteWiringProvider);
    return MaterialApp.router(
      onGenerateTitle: (context) => AppLocalizations.of(context).common_appName,
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: const [Locale('bn'), Locale('en')],
      locale: ref.watch(localeProvider),
      theme: lightTheme(scale),
      darkTheme: darkTheme(scale),
      themeMode: ThemeMode.system,
      builder: (context, child) =>
          UiModeScope(child: child ?? const SizedBox.shrink()),
      routerConfig: ref.watch(routerProvider),
      debugShowCheckedModeBanner: false,
    );
  }
}
