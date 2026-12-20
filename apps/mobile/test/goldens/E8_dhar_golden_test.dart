// ignore_for_file: file_names
import 'package:amar_poribar/features/dhar/state/dhar_providers.dart';
import 'package:amar_poribar/features/dhar/ui/dhar_screen.dart';

import '../features/dhar/dhar_fixtures.dart';
import 'golden_config.dart';

/// Board: Dhar.dc.html.
void main() {
  goldenScreen(
    'E8_dhar',
    const DharScreen(),
    overrides: dharOverrides(FakeDharRepository(entries: dharBoardEntries())),
  );
}
