// ignore_for_file: file_names
import 'package:amar_poribar/features/family/ui/family_screen.dart';

import 'golden_config.dart';

/// Board: Members.dc.html. The default fakes are the board's family: me (আব্বু, owner), আম্মু,
/// দাদি, তানভীর (viewer in রিয়াদ) and one pending invite with 6 days left.
void main() {
  goldenScreen('B4_family', const FamilyScreen());
  goldenScreen('B4_family', const FamilyScreen(), dark: true);
}
