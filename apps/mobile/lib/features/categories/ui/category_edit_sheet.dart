import 'package:flutter/material.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/theme/tokens.dart';
import '../../../data/database/database.dart';
import 'category_icon_ids.dart';

/// What the edit sheet returns: the whole form. The screen sends only what changed.
class CategoryEditResult {
  const CategoryEditResult({
    required this.nameBn,
    required this.nameEn,
    required this.icon,
    required this.isHidden,
  });

  final String nameBn;
  final String nameEn;
  final String? icon;
  final bool isHidden;
}

/// E2 sheet: Bangla and English name, the icon grid, and hide or show. [category] is null when adding.
Future<CategoryEditResult?> showCategoryEditSheet(
  BuildContext context, {
  CachedCategory? category,
}) =>
    showModalBottomSheet<CategoryEditResult>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => CategoryEditSheet(category: category),
    );

class CategoryEditSheet extends StatefulWidget {
  const CategoryEditSheet({super.key, this.category});

  final CachedCategory? category;

  @override
  State<CategoryEditSheet> createState() => _CategoryEditSheetState();
}

class _CategoryEditSheetState extends State<CategoryEditSheet> {
  late final TextEditingController _bn;
  late final TextEditingController _en;
  String? _icon;
  late bool _hidden;
  bool _showError = false;

  @override
  void initState() {
    super.initState();
    final c = widget.category;
    _bn = TextEditingController(text: c?.nameBn ?? '');
    _en = TextEditingController(text: c?.nameEn ?? '');
    _icon = c?.icon;
    _hidden = c?.isHidden ?? false;
  }

  @override
  void dispose() {
    _bn.dispose();
    _en.dispose();
    super.dispose();
  }

  void _save() {
    final bn = _bn.text.trim();
    var en = _en.text.trim();
    if (bn.isEmpty) {
      setState(() => _showError = true);
      return;
    }
    if (en.isEmpty) en = bn;
    Navigator.of(context).pop(
      CategoryEditResult(
        nameBn: bn,
        nameEn: en,
        icon: _icon,
        isHidden: _hidden,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final c = widget.category;
    final isDefault = c != null && !(c.key.startsWith('custom_'));
    final bottom = MediaQuery.of(context).viewInsets.bottom;
    InputDecoration deco(String label, {String? error}) => InputDecoration(
          labelText: label,
          errorText: error,
          filled: true,
          fillColor: AppTokens.white,
          border: OutlineInputBorder(borderRadius: BorderRadius.circular(16)),
        );

    return Padding(
      padding: EdgeInsets.fromLTRB(20, 16, 20, 16 + bottom),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              c == null ? l10n.cat_sheetNewTitle : l10n.cat_sheetEditTitle,
              style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 12),
            TextField(
              key: const Key('cat_name_bn'),
              controller: _bn,
              style: const TextStyle(fontSize: 20),
              decoration: deco(
                l10n.cat_nameBn,
                error: _showError ? l10n.cat_nameRequired : null,
              ),
            ),
            const SizedBox(height: 10),
            TextField(
              key: const Key('cat_name_en'),
              controller: _en,
              style: const TextStyle(fontSize: 20),
              decoration: deco(l10n.cat_nameEn),
            ),
            const SizedBox(height: 14),
            Text(
              l10n.cat_icon,
              style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 8),
            GridView.count(
              key: const Key('cat_icon_grid'),
              crossAxisCount: 5,
              mainAxisSpacing: 8,
              crossAxisSpacing: 8,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              children: [
                for (final e in kCategoryIconIds.entries)
                  _IconCell(
                    id: e.key,
                    icon: e.value,
                    selected: _icon == e.key,
                    onTap: () => setState(() => _icon = e.key),
                  ),
              ],
            ),
            if (isDefault) ...[
              const SizedBox(height: 10),
              Text(
                l10n.cat_defaultNote,
                style: const TextStyle(fontSize: 14, color: AppTokens.muted),
              ),
            ],
            if (c != null) ...[
              const SizedBox(height: 8),
              SizedBox(
                height: 56,
                width: double.infinity,
                child: OutlinedButton.icon(
                  key: const Key('cat_hide_toggle'),
                  onPressed: () => setState(() => _hidden = !_hidden),
                  icon: Icon(
                    _hidden ? Icons.visibility : Icons.visibility_off_outlined,
                    size: 26,
                  ),
                  label: Text(
                    _hidden ? l10n.cat_show : l10n.cat_hide,
                    style: const TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  style: OutlinedButton.styleFrom(
                    shape: const StadiumBorder(),
                    foregroundColor: AppTokens.green,
                    side: const BorderSide(color: AppTokens.green, width: 2),
                  ),
                ),
              ),
            ],
            const SizedBox(height: 12),
            SizedBox(
              height: 64,
              width: double.infinity,
              child: FilledButton(
                key: const Key('cat_save'),
                onPressed: _save,
                style: FilledButton.styleFrom(
                  backgroundColor: AppTokens.green,
                  foregroundColor: AppTokens.white,
                  shape: const StadiumBorder(),
                  textStyle: const TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                child: Text(l10n.cat_save),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _IconCell extends StatelessWidget {
  const _IconCell({
    required this.id,
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  final String id;
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final shape = RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(16),
      side: BorderSide(
        color: selected ? AppTokens.green : AppTokens.inputBorder,
        width: selected ? 3 : 2,
      ),
    );
    return Semantics(
      button: true,
      selected: selected,
      label: id,
      excludeSemantics: true,
      onTap: onTap,
      child: Material(
        color: selected ? AppTokens.greenTint : AppTokens.white,
        shape: shape,
        child: InkWell(
          key: Key('cat_icon_$id'),
          customBorder: shape,
          onTap: onTap,
          child: Icon(
            icon,
            size: 30,
            color: selected ? AppTokens.green : AppTokens.ink,
          ),
        ),
      ),
    );
  }
}
