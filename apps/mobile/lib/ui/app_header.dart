import 'package:flutter/material.dart';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/theme/tokens.dart';
import '../core/theme/ui_scale.dart';

/// Screen header with a back button and title. Board: every inner screen.
class AppHeader extends ConsumerWidget {
  const AppHeader({
    super.key,
    required this.title,
    this.back = true,
    this.actions = const [],
  });

  static const double backSize = 56;
  static const double simpleBackSize = 72;
  static const double titleSize = 26;
  static const String backLabel = 'পেছনে';

  final String title;
  final bool back;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final size = ref.watch(uiScaleProvider) == UiScale.simple
        ? simpleBackSize
        : backSize;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      child: Row(
        children: [
          if (back)
            Semantics(
              button: true,
              label: backLabel,
              excludeSemantics: true,
              onTap: () => Navigator.maybePop(context),
              child: InkResponse(
                onTap: () => Navigator.maybePop(context),
                radius: size / 2,
                child: SizedBox(
                  width: size,
                  height: size,
                  // Design: a chevron, not an arrow.
                  child: const Icon(
                    Icons.chevron_left,
                    size: 38,
                    color: AppTokens.ink,
                  ),
                ),
              ),
            )
          else
            const SizedBox(width: 12),
          Expanded(
            child: Text(
              title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(
                fontSize: titleSize,
                fontWeight: FontWeight.w700,
                color: AppTokens.ink,
              ),
            ),
          ),
          ...actions,
        ],
      ),
    );
  }
}
