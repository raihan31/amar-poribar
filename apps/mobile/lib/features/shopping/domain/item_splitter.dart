import '../../../core/speech/bangla_words.dart';

/// Name and quantity words of one spoken or typed line.
class SplitItem {
  const SplitItem(this.name, this.qty);
  final String name;
  final String? qty;

  @override
  bool operator ==(Object other) =>
      other is SplitItem && other.name == name && other.qty == qty;

  @override
  int get hashCode => Object.hash(name, qty);

  @override
  String toString() => 'SplitItem($name, $qty)';
}

const _units = {
  'কেজি',
  'কিলো',
  'কিলোগ্রাম',
  'গ্রাম',
  'লিটার',
  'পিস',
  'টা',
  'টি',
  'হালি',
  'ডজন',
  'প্যাকেট',
  'কৌটা',
  'বোতল',
  'আঁটি',
  'গজ',
  'মিটার',
  'সের',
  'মণ',
  'ব্যাগ',
  'ধরা',
  'কেজি।',
};

const _fractions = {'আধা', 'আধ', 'দেড়', 'আড়াই', 'সোয়া', 'পৌনে'};

bool _isDigits(String w) => RegExp(r'^[0-9০-৯]+([.,][0-9০-৯]+)?$').hasMatch(w);

bool _isNumber(String w) =>
    _isDigits(w) || _fractions.contains(w) || banglaWordValue(w) != null;

/// Splits "চাল দুই কেজি" into name "চাল" and quantity "দুই কেজি" (T-MOB-63 step 2). The
/// quantity starts at the first number word (digits, "দুই", "আধা", ...) or, when there is none,
/// at a trailing unit word ("চাল কেজি"). A line that starts with a quantity ("২ কেজি চাল") is
/// handled too. When nothing looks like a quantity the whole text is the name.
SplitItem splitShoppingText(String text) {
  final words = text
      .replaceAll(RegExp(r'[।,;]'), ' ')
      .trim()
      .split(RegExp(r'\s+'))
      .where((w) => w.isNotEmpty)
      .toList();
  if (words.isEmpty) return const SplitItem('', null);

  // Leading quantity: number [unit] name...
  if (words.length > 1 && _isNumber(words.first)) {
    var end = 1;
    if (words.length > 2 && _units.contains(words[1])) end = 2;
    if (end < words.length) {
      return SplitItem(
        words.sublist(end).join(' '),
        words.sublist(0, end).join(' '),
      );
    }
  }
  for (var i = 1; i < words.length; i++) {
    if (_isNumber(words[i])) {
      return SplitItem(
        words.sublist(0, i).join(' '),
        words.sublist(i).join(' '),
      );
    }
  }
  if (words.length > 1 && _units.contains(words.last)) {
    return SplitItem(
      words.sublist(0, words.length - 1).join(' '),
      words.last,
    );
  }
  return SplitItem(words.join(' '), null);
}
