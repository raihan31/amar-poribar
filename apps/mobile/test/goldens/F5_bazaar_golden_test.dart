// ignore_for_file: file_names
import 'package:amar_poribar/features/shopping/state/shopping_providers.dart';
import 'package:amar_poribar/features/shopping/ui/bazaar_screen.dart';

import '../features/shopping/bazaar_fixtures.dart';
import 'golden_config.dart';

/// Board: Bazaar.dc.html.
void main() {
  goldenScreen(
    'F5_bazaar',
    const BazaarScreen(),
    overrides:
        bazaarOverrides(FakeShoppingRepository(items: bazaarBoardItems())),
  );
}
