import 'package:flutter/material.dart';

import '../../../ui/category_icon.dart';

/// The icon ids the API accepts (`CATEGORY_ICON_IDS` in `@amar-poribar/shared`), each drawn with
/// a vector icon. Order is the order of the grid in the edit sheet.
const Map<String, IconData> kCategoryIconIds = {
  'bag': Icons.shopping_bag_outlined,
  'home': Icons.home_outlined,
  'bolt': Icons.bolt,
  'flame': Icons.local_fire_department_outlined,
  'drop': Icons.water_drop_outlined,
  'wifi': Icons.wifi,
  'phone': Icons.smartphone,
  'ride': Icons.directions_bus_outlined,
  'school': Icons.menu_book_outlined,
  'pulse': Icons.medical_services_outlined,
  'helper': Icons.cleaning_services_outlined,
  'shirt': Icons.checkroom,
  'plate': Icons.restaurant,
  'hands': Icons.handshake_outlined,
  'heart': Icons.volunteer_activism_outlined,
  'gift': Icons.card_giftcard,
  'basket': Icons.shopping_basket_outlined,
  'comb': Icons.spa_outlined,
  'film': Icons.movie_outlined,
  'bank': Icons.account_balance_outlined,
  'receipt': Icons.receipt_long_outlined,
  'box': Icons.chair_outlined,
  'wallet': Icons.savings_outlined,
  'shop': Icons.storefront_outlined,
  'plane': Icons.flight_takeoff,
  'key': Icons.apartment,
  'dots': Icons.more_horiz,
};

/// A chosen icon id wins; otherwise the picture of the default category's key.
IconData categoryIconFor({String? key, String? icon}) =>
    kCategoryIconIds[icon] ?? categoryIconData(key);
