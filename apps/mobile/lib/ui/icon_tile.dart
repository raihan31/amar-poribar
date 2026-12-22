import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/theme/tokens.dart';
import '../core/theme/ui_scale.dart';

/// Rounded tile with a big icon and label. Board: Home.dc.html, Simple mode home.
class IconTile extends ConsumerWidget {
  const IconTile({
    super.key,
    required this.icon,
    required this.label,
    required this.onTap,
    this.iconSize = defaultIconSize,
    this.labelSize = defaultLabelSize,
    this.color = AppTokens.greenTint,
    this.foreground = AppTokens.deepGreen,
  });

  static const double radius = 22;
  static const double defaultIconSize = 30;
  static const double defaultLabelSize = 17;
  static const double normalHeight = 84;
  static const double simpleHeight = 112;

  final IconData icon;
  final String label;
  final VoidCallback? onTap;

  /// Simple mode home uses 48 dp icons and 20 sp labels.
  final double iconSize;
  final double labelSize;
  final Color color;
  final Color foreground;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final simple = ref.watch(uiScaleProvider) == UiScale.simple;
    return Semantics(
      container: true,
      button: true,
      label: label,
      excludeSemantics: true,
      onTap: onTap,
      child: Material(
        color: color,
        borderRadius: BorderRadius.circular(radius),
        child: InkWell(
          borderRadius: BorderRadius.circular(radius),
          onTap: onTap,
          child: ConstrainedBox(
            constraints: BoxConstraints(
              minHeight: simple ? simpleHeight : normalHeight,
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 8),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(icon, size: iconSize, color: foreground),
                  const SizedBox(height: 6),
                  Text(
                    label,
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      fontSize: labelSize,
                      fontWeight: FontWeight.w700,
                      color: foreground,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
