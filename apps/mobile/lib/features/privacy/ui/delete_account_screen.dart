import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../app/redirects.dart';
import '../../../core/l10n/l10n_x.dart';
import '../../../core/money/money_format.dart';
import '../../../core/money/numeral_style_provider.dart';
import '../../../core/theme/tokens.dart';
import '../../../core/theme/ui_scale.dart';
import '../../../presentation/providers/auth_provider.dart';
import '../../../ui/big_button.dart';
import '../data/privacy_repository.dart';
import '../state/privacy_providers.dart';

/// F7: download my data, then ask for erasure (FR-AUTH-05, FR-PRIV-03, FR-PRIV-04).
/// Board: DeleteAccount.dc.html. Route `/delete-account`.
class DeleteAccountScreen extends ConsumerStatefulWidget {
  const DeleteAccountScreen({super.key});

  @override
  ConsumerState<DeleteAccountScreen> createState() =>
      _DeleteAccountScreenState();
}

enum _Export { idle, working, ready, failed }

class _DeleteAccountScreenState extends ConsumerState<DeleteAccountScreen> {
  final _digits = TextEditingController();
  Timer? _poll;
  _Export _export = _Export.idle;
  String? _exportUrl;
  bool _busy = false;
  bool _failed = false;
  bool _done = false;

  @override
  void initState() {
    super.initState();
    _digits.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    _poll?.cancel();
    _digits.dispose();
    super.dispose();
  }

  /// The last 3 digits I must type, in Latin digits (Bangla digits typed are accepted too).
  bool _matches(String phone) {
    if (phone.length < 3) return false;
    final want = phone.substring(phone.length - 3);
    return toLatinDigits(_digits.text.trim()) == want;
  }

  Future<void> _startExport() async {
    final repo = ref.read(privacyRepositoryProvider);
    setState(() => _export = _Export.working);
    try {
      final job = await repo.requestExport();
      _handle(job);
      if (_export == _Export.working) {
        _poll?.cancel();
        _poll = Timer.periodic(ref.read(exportPollIntervalProvider), (_) async {
          try {
            _handle(await repo.exportStatus(job.id));
          } catch (_) {
            // Keep asking; a dropped request must not end the wait.
          }
        });
      }
    } catch (_) {
      if (mounted) setState(() => _export = _Export.failed);
    }
  }

  void _handle(ExportJob job) {
    if (!mounted) return;
    switch (job.phase) {
      case ExportPhase.pending:
        break;
      case ExportPhase.failed:
        _poll?.cancel();
        setState(() => _export = _Export.failed);
      case ExportPhase.ready:
        _poll?.cancel();
        setState(() {
          _export = _Export.ready;
          _exportUrl = job.url;
        });
        _open();
    }
  }

  Future<void> _open() async {
    final url = _exportUrl;
    if (url == null) return;
    await ref.read(externalLinkLauncherProvider)(Uri.parse(url));
  }

  Future<void> _erase() async {
    setState(() {
      _busy = true;
      _failed = false;
    });
    try {
      await ref
          .read(privacyRepositoryProvider)
          .scheduleErasure(toLatinDigits(_digits.text.trim()));
      if (mounted) setState(() => _done = true);
    } catch (_) {
      if (mounted) {
        setState(() {
          _busy = false;
          _failed = true;
        });
      }
    }
  }

  /// Signs out on the phone; the pending-erasure banner stays for the next login.
  Future<void> _finish() => ref.read(authProvider.notifier).signOut();

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final ownerBlocked = ref.watch(ownerBlockProvider).valueOrNull ?? false;
    final phone = ref.watch(myPhoneProvider).valueOrNull ?? '';
    final scale = ref.watch(uiScaleProvider);

    if (_done) {
      return Scaffold(
        backgroundColor: AppTokens.bg,
        body: SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Icon(
                  Icons.check_circle,
                  size: 72,
                  color: AppTokens.statusOk,
                ),
                const SizedBox(height: 20),
                Text(
                  key: const Key('priv_done'),
                  l10n.priv_doneTitle,
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    fontSize: 22,
                    fontWeight: FontWeight.w700,
                    color: AppTokens.ink,
                    height: 1.4,
                  ),
                ),
                const SizedBox(height: 28),
                BigButton(
                  key: const Key('priv_done_ok'),
                  label: l10n.priv_doneOk,
                  onPressed: _finish,
                ),
              ],
            ),
          ),
        ),
      );
    }

    final canErase = !ownerBlocked && !_busy && _matches(phone);
    final typed = _digits.text.trim().length >= 3 && !_matches(phone);
    return Scaffold(
      backgroundColor: AppTokens.bg,
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(20, 12, 20, 24),
          children: [
            Row(
              children: [
                IconButton(
                  tooltip: l10n.priv_back,
                  constraints:
                      const BoxConstraints.tightFor(width: 56, height: 56),
                  icon: const Icon(Icons.chevron_left, size: 32),
                  onPressed: () => Navigator.of(context).maybePop(),
                ),
                Expanded(
                  child: Semantics(
                    header: true,
                    child: Text(
                      l10n.priv_title,
                      style: const TextStyle(
                        fontSize: 26,
                        fontWeight: FontWeight.w700,
                        color: AppTokens.ink,
                      ),
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            _Column(
              key: const Key('priv_gone'),
              icon: Icons.delete_outline,
              title: l10n.priv_goneTitle,
              lines: [l10n.priv_gone1, l10n.priv_gone2],
              tint: AppTokens.dangerTint,
              ink: AppTokens.dangerInk,
            ),
            const SizedBox(height: 12),
            _Column(
              key: const Key('priv_stays'),
              icon: Icons.check_circle_outline,
              title: l10n.priv_staysTitle,
              lines: [l10n.priv_stays1],
              tint: AppTokens.greenTint,
              ink: AppTokens.deepGreen,
            ),
            const SizedBox(height: 16),
            BigButton(
              key: const Key('priv_export'),
              label: l10n.priv_export,
              icon: Icons.download,
              style: BigButtonStyle.outline,
              // The red button below is 56 dp; this one is always taller.
              height: scale.primaryHeight < 64 ? 64 : scale.primaryHeight + 8,
              onPressed: _export == _Export.working ? null : _startExport,
            ),
            if (_export != _Export.idle) ...[
              const SizedBox(height: 10),
              Row(
                key: const Key('priv_export_status'),
                children: [
                  Icon(
                    switch (_export) {
                      _Export.working => Icons.hourglass_top,
                      _Export.ready => Icons.check_circle,
                      _ => Icons.error_outline,
                    },
                    color: _export == _Export.failed
                        ? AppTokens.danger
                        : AppTokens.green,
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      switch (_export) {
                        _Export.working => l10n.priv_exportWorking,
                        _Export.ready => l10n.priv_exportReady,
                        _ => l10n.priv_exportFailed,
                      },
                      style: const TextStyle(fontSize: 16, height: 1.4),
                    ),
                  ),
                  if (_export == _Export.ready)
                    TextButton(
                      key: const Key('priv_export_open'),
                      onPressed: _open,
                      child: Text(l10n.priv_exportOpen),
                    ),
                ],
              ),
            ],
            const SizedBox(height: 20),
            if (ownerBlocked)
              Container(
                key: const Key('priv_owner_block'),
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: AppTokens.amberTint,
                  borderRadius: BorderRadius.circular(20),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        const Icon(
                          Icons.warning_amber_rounded,
                          color: AppTokens.amberInk,
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            l10n.priv_ownerBlock,
                            style: const TextStyle(
                              fontSize: 17,
                              fontWeight: FontWeight.w700,
                              color: AppTokens.amberInk,
                              height: 1.4,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    BigButton(
                      key: const Key('priv_transfer'),
                      label: l10n.priv_transfer,
                      style: BigButtonStyle.amber,
                      onPressed: () =>
                          GoRouter.maybeOf(context)?.push(Routes.family),
                    ),
                  ],
                ),
              )
            else ...[
              Text(
                l10n.priv_confirm,
                style: const TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w600,
                  height: 1.4,
                ),
              ),
              const SizedBox(height: 8),
              TextField(
                key: const Key('priv_digits'),
                controller: _digits,
                keyboardType: TextInputType.number,
                textAlign: TextAlign.center,
                maxLength: 3,
                inputFormatters: [
                  FilteringTextInputFormatter.allow(RegExp('[0-9০-৯]')),
                ],
                style: const TextStyle(
                  fontSize: 28,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 8,
                ),
                decoration: InputDecoration(
                  counterText: '',
                  errorText: typed ? l10n.priv_mismatch : null,
                  filled: true,
                  fillColor: AppTokens.white,
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(16),
                    borderSide: const BorderSide(color: AppTokens.inputBorder),
                  ),
                ),
              ),
              const SizedBox(height: 14),
              BigButton(
                key: const Key('priv_delete'),
                label: l10n.priv_delete,
                icon: Icons.delete_outline,
                style: BigButtonStyle.danger,
                height: AppTokens.primaryMin,
                onPressed: canErase ? _erase : null,
              ),
              if (_failed)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    l10n.priv_failed,
                    style: const TextStyle(color: AppTokens.danger),
                  ),
                ),
              const SizedBox(height: 12),
              Text(
                l10n.priv_note,
                style: const TextStyle(
                  fontSize: 15,
                  color: AppTokens.muted,
                  height: 1.4,
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _Column extends StatelessWidget {
  const _Column({
    super.key,
    required this.icon,
    required this.title,
    required this.lines,
    required this.tint,
    required this.ink,
  });

  final IconData icon;
  final String title;
  final List<String> lines;
  final Color tint;
  final Color ink;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: AppTokens.white,
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: AppTokens.border),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Semantics(
              header: true,
              child: Text(
                title,
                style: TextStyle(
                  fontSize: 17,
                  fontWeight: FontWeight.w700,
                  color: ink,
                ),
              ),
            ),
            for (final l in lines)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(icon, size: 22, color: ink),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(l, style: const TextStyle(fontSize: 16)),
                    ),
                  ],
                ),
              ),
          ],
        ),
      );
}

/// The banner shown after the next login while an erasure is pending (FR-PRIV-04). "বাতিল
/// করুন" calls `DELETE /me/erasure`. Shows nothing when no erasure waits.
class PendingErasureBanner extends ConsumerStatefulWidget {
  const PendingErasureBanner({super.key});

  @override
  ConsumerState<PendingErasureBanner> createState() =>
      _PendingErasureBannerState();
}

class _PendingErasureBannerState extends ConsumerState<PendingErasureBanner> {
  ErasureRequest? _pending;
  bool _cancelled = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final p = await ref.read(privacyRepositoryProvider).pendingErasure();
      if (mounted) setState(() => _pending = p);
    } catch (_) {
      // No local store yet: no banner.
    }
  }

  Future<void> _cancel() async {
    await ref.read(privacyRepositoryProvider).cancelErasure();
    if (mounted) {
      setState(() {
        _pending = null;
        _cancelled = true;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    if (_cancelled) {
      return Padding(
        padding: const EdgeInsets.all(12),
        child: Text(key: const Key('priv_cancelled'), l10n.priv_cancelled),
      );
    }
    final due = _pending?.dueAt;
    if (due == null) return const SizedBox.shrink();
    final bn = ref.watch(numeralStyleProvider) == NumeralStyle.bangla;
    var date = '${due.day}/${due.month}/${due.year}';
    if (bn) date = toBanglaDigits(date);
    return Container(
      key: const Key('priv_banner'),
      margin: const EdgeInsets.fromLTRB(16, 8, 16, 0),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppTokens.amberTint,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Row(
        children: [
          const Icon(Icons.warning_amber_rounded, color: AppTokens.amberInk),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              l10n.priv_banner(date),
              style: const TextStyle(
                color: AppTokens.amberInk,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          TextButton(
            key: const Key('priv_banner_cancel'),
            onPressed: _cancel,
            child: Text(l10n.priv_cancel),
          ),
        ],
      ),
    );
  }
}
