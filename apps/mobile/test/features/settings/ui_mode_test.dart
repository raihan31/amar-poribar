import 'package:amar_poribar/core/theme/ui_scale.dart';
import 'package:amar_poribar/features/settings/state/preferences_controller.dart';
import 'package:amar_poribar/features/settings/state/ui_mode.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/pump_app.dart';

void main() {
  testWidgets('Simple mode scales text by 1.3, normal leaves it alone',
      (t) async {
    double? scale;
    await pumpApp(
      t,
      UiModeScope(
        child: Builder(
          builder: (c) {
            scale = MediaQuery.textScalerOf(c).scale(10);
            return const SizedBox();
          },
        ),
      ),
      overrides: [uiScaleProvider.overrideWith((ref) => UiScale.simple)],
    );
    expect(scale, closeTo(13, 0.001));
    await appContainer(t)
        .read(preferencesProvider.notifier)
        .setSimpleMode(false);
    await t.pump();
    expect(appContainer(t).read(uiModeProvider), UiScale.normal);
    expect(scale, closeTo(10, 0.001));
  });
}
