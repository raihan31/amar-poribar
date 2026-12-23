import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../app/redirects.dart';
import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money.dart';
import '../../../core/money/money_format.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/speech/bangla_words.dart';
import '../../../core/speech/categories.dart';
import '../../../core/theme/tokens.dart';
import '../../../data/database/database.dart';
import '../../../presentation/providers/auth_provider.dart';
import '../../../ui/big_button.dart';
import '../../entry/ui/category_picker_screen.dart';
import '../data/receipt_image.dart';
import '../state/receipt_controller.dart';

/// D6 · photo of a bazaar memo to entries (route `/receipt`). Board: Receipt.dc.html.
///
/// [pendingId] opens a photo that was read after the phone came back online (F4).
class ReceiptScreen extends ConsumerStatefulWidget {
  const ReceiptScreen({super.key, this.pendingId});

  final String? pendingId;

  @override
  ConsumerState<ReceiptScreen> createState() => _ReceiptState();
}

class _ReceiptState extends ConsumerState<ReceiptScreen> {
  @override
  void initState() {
    super.initState();
    final id = widget.pendingId;
    if (id != null) {
      WidgetsBinding.instance.addPostFrameCallback(
        (_) => ref.read(receiptControllerProvider.notifier).loadQueued(id),
      );
    }
  }

  void _leave() {
    final router = GoRouter.maybeOf(context);
    if (router != null && router.canPop()) {
      router.pop();
    } else if (router != null) {
      router.go(Routes.home);
    } else {
      Navigator.of(context).maybePop();
    }
  }

  Future<void> _pickCategory(ReceiptGroup g) async {
    final picked = await context.push<CachedCategory>(
      Routes.addCategory,
      extra: CategoryPickerArgs(
        amountPaisa: g.amountPaisa,
        caption: categoryByKey(g.categoryKey)?.nameBn ?? '',
      ),
    );
    if (picked != null && mounted) {
      ref
          .read(receiptControllerProvider.notifier)
          .setGroupCategory(g.categoryKey, picked.key);
    }
  }

  Future<int?> _askAmount(int current) async {
    final taka = await showDialog<int>(
      context: context,
      builder: (_) => _AmountDialog(initialTaka: current ~/ 100),
    );
    return taka == null ? null : taka * 100;
  }

  Future<void> _editGroup(ReceiptGroup g) async {
    final v = await _askAmount(g.amountPaisa);
    if (v != null && mounted) {
      ref
          .read(receiptControllerProvider.notifier)
          .setGroupAmount(g.categoryKey, v);
    }
  }

  Future<void> _editTotal(int current) async {
    final v = await _askAmount(current);
    if (v != null && mounted) {
      ref.read(receiptControllerProvider.notifier).setTotal(v);
    }
  }

  Future<void> _save() async {
    try {
      final r = await ref.read(receiptControllerProvider.notifier).save();
      if (r == ReceiptSave.saved && mounted) _leave();
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(context.l10n.receipt_saveFailed)),
        );
      }
    }
  }

  String _speech(ReceiptState s) => [
        for (final g in s.groups)
          '${categoryByKey(g.categoryKey)?.nameBn ?? ''} '
              '${numberToBanglaWords(g.amountPaisa ~/ 100)}',
      ].join(', ');

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final s = ref.watch(receiptControllerProvider);
    return Scaffold(
      backgroundColor: AppTokens.bg,
      appBar: AppBar(
        backgroundColor: AppTokens.bg,
        elevation: 0,
        leading: Semantics(
          button: true,
          label: MaterialLocalizations.of(context).backButtonTooltip,
          excludeSemantics: true,
          onTap: _leave,
          child: IconButton(
            icon: const Icon(Icons.chevron_left, size: 36),
            onPressed: _leave,
          ),
        ),
        title: Text(
          l10n.receipt_title,
          style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w700),
        ),
      ),
      body: SafeArea(
        child: s.phase == ReceiptPhase.result || s.phase == ReceiptPhase.saving
            ? _result(context, s)
            : _start(context, s),
      ),
    );
  }

  Widget _start(BuildContext context, ReceiptState s) {
    final l10n = context.l10n;
    final working = s.phase == ReceiptPhase.working;
    final note = switch (s.problem) {
      ReceiptProblem.quota => l10n.receipt_quota,
      ReceiptProblem.offline => l10n.receipt_offline,
      ReceiptProblem.unavailable => l10n.receipt_unavailable,
      ReceiptProblem.tooLarge => l10n.receipt_tooLarge,
      ReceiptProblem.other => l10n.receipt_problem,
      null => null,
    };
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            working ? l10n.receipt_reading : l10n.receipt_intro,
            style: const TextStyle(fontSize: 18, color: AppTokens.muted),
          ),
          if (note != null)
            Padding(
              padding: const EdgeInsets.only(top: 16),
              child: Text(
                note,
                key: const Key('receipt_note'),
                style: const TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.w600,
                  color: AppTokens.danger,
                ),
              ),
            ),
          const Spacer(),
          BigButton(
            key: const Key('receipt_camera'),
            label: l10n.receipt_camera,
            icon: Icons.photo_camera_outlined,
            onPressed: working ? null : () => _capture(ReceiptSource.camera),
          ),
          const SizedBox(height: 12),
          BigButton(
            key: const Key('receipt_gallery'),
            label: l10n.receipt_gallery,
            icon: Icons.photo_library_outlined,
            style: BigButtonStyle.outline,
            onPressed: working ? null : () => _capture(ReceiptSource.gallery),
          ),
        ],
      ),
    );
  }

  Future<void> _capture(ReceiptSource source) =>
      ref.read(receiptControllerProvider.notifier).capture(source);

  Widget _result(BuildContext context, ReceiptState s) {
    final l10n = context.l10n;
    final style = ref.watch(numeralStyleProvider);
    String money(int p) => formatMoney(Money(p), style: style);
    final groups = s.groups;
    final saving = s.phase == ReceiptPhase.saving;
    final speech = _speech(s);
    return ListView(
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
      children: [
        _Photo(file: s.photo),
        const SizedBox(height: 4),
        Text(
          l10n.receipt_shrunk,
          style: const TextStyle(fontSize: 13, color: AppTokens.muted),
        ),
        const SizedBox(height: 10),
        Text(
          groups.length > 1
              ? l10n.receipt_groups(
                  style == NumeralStyle.bangla
                      ? toBanglaDigits('${groups.length}')
                      : '${groups.length}',
                )
              : l10n.receipt_oneGroup,
          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
        ),
        const SizedBox(height: 8),
        for (final g in groups) ...[
          _GroupRow(
            key: Key('receipt_group_${g.categoryKey}'),
            group: g,
            amount: money(g.amountPaisa),
            onCategory: () => _pickCategory(g),
            onAmount: () => _editGroup(g),
          ),
          const SizedBox(height: 8),
        ],
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 6),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.baseline,
            textBaseline: TextBaseline.alphabetic,
            children: [
              Text(
                l10n.receipt_total,
                style: const TextStyle(fontSize: 17, color: AppTokens.muted),
              ),
              const Spacer(),
              InkWell(
                key: const Key('receipt_total'),
                onTap: () => _editTotal(s.totalPaisa),
                child: Text(
                  money(s.totalPaisa),
                  style: TextStyle(
                    fontSize: 34,
                    fontWeight: FontWeight.w700,
                    color: s.sumsMatch ? AppTokens.green : AppTokens.danger,
                  ),
                ),
              ),
            ],
          ),
        ),
        if (s.mismatch || !s.sumsMatch)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text(
              l10n.receipt_mismatch,
              key: const Key('receipt_mismatch'),
              style: const TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w600,
                color: AppTokens.danger,
              ),
            ),
          ),
        const SizedBox(height: 10),
        SizedBox(
          height: 56,
          child: TextButton.icon(
            key: const Key('receipt_listen'),
            style: TextButton.styleFrom(
              backgroundColor: const Color(0xFFE6F2E3),
              foregroundColor: AppTokens.green,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(28),
              ),
            ),
            onPressed: () => ref.read(voiceServiceProvider).speak(speech),
            icon: const Icon(Icons.volume_up_outlined, size: 26),
            label: Text(
              l10n.receipt_listen(speech),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
            ),
          ),
        ),
        const SizedBox(height: 10),
        Container(
          constraints: const BoxConstraints(minHeight: 56),
          padding: const EdgeInsets.symmetric(horizontal: 14),
          decoration: BoxDecoration(
            color: AppTokens.white,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: const Color(0xFFE8DCC8), width: 2),
          ),
          child: Row(
            children: [
              const Icon(
                Icons.photo_camera_outlined,
                size: 26,
                color: AppTokens.green,
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Text.rich(
                  TextSpan(
                    text: l10n.receipt_keepPhoto,
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                    ),
                    children: [
                      TextSpan(
                        text: ' ${l10n.receipt_keepPhotoHint}',
                        style: const TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w500,
                          color: AppTokens.muted,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              Switch(
                key: const Key('receipt_attach'),
                value: s.attach,
                activeThumbColor: AppTokens.white,
                activeTrackColor: AppTokens.green,
                onChanged: (_) =>
                    ref.read(receiptControllerProvider.notifier).toggleAttach(),
              ),
            ],
          ),
        ),
        const SizedBox(height: 20),
        Row(
          children: [
            SizedBox(
              width: 96,
              child: BigButton(
                key: const Key('receipt_discard'),
                label: l10n.receipt_no,
                icon: Icons.close,
                style: BigButtonStyle.dangerOutline,
                stacked: true,
                height: 72,
                onPressed: saving
                    ? null
                    : () async {
                        await ref
                            .read(receiptControllerProvider.notifier)
                            .discard();
                      },
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: BigButton(
                key: const Key('receipt_save'),
                label: groups.length > 1
                    ? l10n.receipt_saveAll
                    : l10n.receipt_save,
                icon: Icons.check,
                height: 72,
                onPressed: saving ? null : _save,
              ),
            ),
          ],
        ),
      ],
    );
  }
}

class _Photo extends StatelessWidget {
  const _Photo({required this.file});

  final File? file;

  @override
  Widget build(BuildContext context) {
    final f = file;
    return Container(
      key: const Key('receipt_photo'),
      height: 150,
      margin: const EdgeInsets.only(top: 6),
      decoration: BoxDecoration(
        color: const Color(0xFFF1E6D3),
        borderRadius: BorderRadius.circular(20),
      ),
      clipBehavior: Clip.antiAlias,
      child: f == null
          ? const Icon(Icons.receipt_long, size: 56, color: AppTokens.muted)
          : Image.file(
              f,
              fit: BoxFit.cover,
              width: double.infinity,
              errorBuilder: (_, __, ___) => const Icon(
                Icons.receipt_long,
                size: 56,
                color: AppTokens.muted,
              ),
            ),
    );
  }
}

class _GroupRow extends StatelessWidget {
  const _GroupRow({
    super.key,
    required this.group,
    required this.amount,
    required this.onCategory,
    required this.onAmount,
  });

  final ReceiptGroup group;
  final String amount;
  final VoidCallback onCategory;
  final VoidCallback onAmount;

  @override
  Widget build(BuildContext context) {
    final cat = categoryByKey(group.categoryKey);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: AppTokens.white,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: const Color(0xFFE8DCC8), width: 2),
      ),
      child: Row(
        children: [
          InkWell(
            key: Key('receipt_cat_${group.categoryKey}'),
            onTap: onCategory,
            borderRadius: BorderRadius.circular(16),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 48,
                  height: 48,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: const Color(0xFFFDEBCB),
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: Text(
                    cat?.icon ?? '📦',
                    style: const TextStyle(fontSize: 26),
                  ),
                ),
                const SizedBox(width: 12),
                ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 150),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        cat?.nameBn ?? group.categoryKey,
                        style: const TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      Text(
                        group.items,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 13,
                          color: AppTokens.muted,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const Spacer(),
          InkWell(
            key: Key('receipt_amount_${group.categoryKey}'),
            onTap: onAmount,
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Text(
                amount,
                style:
                    const TextStyle(fontSize: 22, fontWeight: FontWeight.w700),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _AmountDialog extends StatefulWidget {
  const _AmountDialog({required this.initialTaka});

  final int initialTaka;

  @override
  State<_AmountDialog> createState() => _AmountDialogState();
}

class _AmountDialogState extends State<_AmountDialog> {
  late final _c = TextEditingController(text: '${widget.initialTaka}');

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return AlertDialog(
      title: Text(l10n.receipt_editAmount),
      content: TextField(
        key: const Key('receipt_amount_field'),
        controller: _c,
        autofocus: true,
        keyboardType: TextInputType.number,
        inputFormatters: [FilteringTextInputFormatter.digitsOnly],
        style: const TextStyle(fontSize: 24),
      ),
      actions: [
        TextButton(
          key: const Key('receipt_amount_ok'),
          onPressed: () => Navigator.of(context).pop(int.tryParse(_c.text)),
          child: Text(l10n.receipt_ok, style: const TextStyle(fontSize: 18)),
        ),
      ],
    );
  }
}
