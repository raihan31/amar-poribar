// ignore_for_file: file_names
import 'package:amar_poribar/core/theme/ui_scale.dart';
import 'package:amar_poribar/features/home/ui/simple_home_screen.dart';
import 'package:amar_poribar/features/settings/state/ui_mode.dart';

import 'golden_config.dart';

void main() {
  goldenScreen(
    'D3_simple_home',
    const UiModeScope(child: SimpleHomeScreen()),
    scale: UiScale.simple,
    overrides: [uiScaleProvider.overrideWith((ref) => UiScale.simple)],
    acTag: 'AC-11',
  );
}
