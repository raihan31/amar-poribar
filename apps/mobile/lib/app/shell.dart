import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/theme/ui_scale.dart';
import '../features/chat/state/chat_providers.dart';
import '../ui/bottom_tabs.dart';

export '../features/chat/state/chat_providers.dart' show totalUnreadProvider;

/// The five-tab frame around the shell branches.
class AppShell extends ConsumerWidget {
  const AppShell({super.key, required this.navigationShell});

  final StatefulNavigationShell navigationShell;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Scaffold(
      body: navigationShell,
      // The Simple-mode home has no tab bar (T-MOB-50); other screens keep it.
      bottomNavigationBar: navigationShell.currentIndex == 0 &&
              ref.watch(uiScaleProvider) == UiScale.simple
          ? null
          : AppBottomTabs(
              index: navigationShell.currentIndex,
              chatBadge: ref.watch(totalUnreadProvider),
              onSelect: (i) => navigationShell.goBranch(
                i,
                initialLocation: i == navigationShell.currentIndex,
              ),
            ),
    );
  }
}
