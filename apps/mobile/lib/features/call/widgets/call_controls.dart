import 'package:flutter/material.dart';

import '../../../core/theme/tokens.dart';
import '../../../l10n/gen/app_localizations.dart';

const _disc = Color(0xFF3A3228);

/// Bottom row of screen 5: mic 72, hang-up 88, camera 72, each with its word underneath. An
/// off mic or camera shows a slash icon and the word "বন্ধ" (never colour or icon alone).
class CallControls extends StatelessWidget {
  const CallControls({
    super.key,
    required this.micOn,
    required this.cameraOn,
    required this.onMic,
    required this.onCamera,
    required this.onEnd,
  });

  final bool micOn;
  final bool cameraOn;
  final VoidCallback onMic;
  final VoidCallback onCamera;
  final VoidCallback onEnd;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return Row(
      crossAxisAlignment: CrossAxisAlignment.end,
      children: [
        Expanded(
          child: CallDisc(
            discKey: const Key('call-mic'),
            size: 72,
            color: _disc,
            icon: micOn ? Icons.mic_none : Icons.mic_off_outlined,
            label: l10n.call_mic,
            offLabel: micOn ? null : l10n.call_off,
            onTap: onMic,
          ),
        ),
        Expanded(
          child: CallDisc(
            discKey: const Key('call-end'),
            size: 88,
            color: AppTokens.danger,
            icon: Icons.call_end,
            label: l10n.call_end,
            bold: true,
            onTap: onEnd,
          ),
        ),
        Expanded(
          child: CallDisc(
            discKey: const Key('call-camera'),
            size: 72,
            color: _disc,
            icon: cameraOn
                ? Icons.videocam_outlined
                : Icons.videocam_off_outlined,
            label: l10n.call_camera,
            offLabel: cameraOn ? null : l10n.call_off,
            onTap: onCamera,
          ),
        ),
      ],
    );
  }
}

/// A round button with its label below. Reused by the incoming screen (88 dp answer/decline).
class CallDisc extends StatelessWidget {
  const CallDisc({
    super.key,
    this.discKey,
    required this.size,
    required this.color,
    required this.icon,
    required this.label,
    required this.onTap,
    this.offLabel,
    this.bold = false,
  });

  final Key? discKey;
  final double size;
  final Color color;
  final IconData icon;
  final String label;
  final String? offLabel;
  final bool bold;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Semantics(
          button: true,
          label: offLabel == null ? label : '$label $offLabel',
          excludeSemantics: true,
          child: SizedBox(
            key: discKey,
            width: size,
            height: size,
            child: Material(
              color: color,
              shape: const CircleBorder(),
              child: InkWell(
                customBorder: const CircleBorder(),
                onTap: onTap,
                child: Icon(icon, size: size * .44, color: AppTokens.white),
              ),
            ),
          ),
        ),
        const SizedBox(height: 6),
        Text(
          label,
          style: TextStyle(
            fontSize: bold ? 16 : 15,
            fontWeight: bold ? FontWeight.w700 : FontWeight.w600,
            color: AppTokens.white,
          ),
        ),
        if (offLabel != null)
          Text(
            offLabel!,
            style: const TextStyle(
              fontSize: 14,
              fontWeight: FontWeight.w700,
              color: Color(0xFFF4C7B8),
            ),
          ),
      ],
    );
  }
}
