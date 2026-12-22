// ignore_for_file: file_names
import 'package:amar_poribar/domain/models/api/me.dart';
import 'package:amar_poribar/domain/models/member.dart';
import 'package:amar_poribar/domain/models/role.dart';
import 'package:amar_poribar/features/buzz/state/buzz_providers.dart';
import 'package:amar_poribar/features/buzz/ui/incoming_buzz_screen.dart';
import 'package:amar_poribar/features/family/data/family_repository.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';
import 'package:flutter/widgets.dart';

import 'golden_config.dart';

/// The sender of Incoming.dc.html: "আব্বু" with the first avatar colours.
class _Family implements FamilyRepository {
  @override
  Stream<List<Member>> watchMembers(String familyId) async* {
    yield const [
      Member(userId: 'u-abbu', name: 'আব্বু', role: FamilyRole.owner),
    ];
  }

  @override
  Future<FamilyInfo> current() async =>
      const FamilyInfo('f-rahim', 'রহিম পরিবার', 'member');

  @override
  Future<void> refresh(String familyId) async {}
}

void main() {
  goldenScreen(
    '6_incoming_buzz',
    // The still frame: reduce motion keeps the rings from looping forever.
    Builder(
      builder: (context) => MediaQuery(
        data: MediaQuery.of(context).copyWith(disableAnimations: true),
        child: const IncomingBuzzScreen(nudgeId: 'n1'),
      ),
    ),
    overrides: [
      familyRepositoryProvider.overrideWithValue(_Family()),
      nudgeRepositoryProvider.overrideWithValue(
        FakeNudgeRepository()
          ..received['n1'] = const IncomingNudge(
            nudgeId: 'n1',
            fromUserId: 'u-abbu',
            phraseText: 'খেতে আসুন',
          ),
      ),
    ],
  );
}
