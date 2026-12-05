// ignore_for_file: file_names
import 'package:amar_poribar/domain/models/api/me.dart';
import 'package:amar_poribar/domain/models/member.dart';
import 'package:amar_poribar/domain/models/role.dart';
import 'package:amar_poribar/features/buzz/ui/buzz_screen.dart';
import 'package:amar_poribar/features/family/data/family_repository.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';

import 'golden_config.dart';

/// The four people of Buzz.dc.html in board order and colours; the sender is someone else.
class _BoardFamily implements FamilyRepository {
  static const _members = [
    Member(
      userId: 'u-ammu',
      name: 'আম্মু',
      role: FamilyRole.admin,
      avatarIndex: 0,
    ),
    Member(
      userId: 'u-abbu',
      name: 'আব্বু',
      role: FamilyRole.owner,
      avatarIndex: 3,
    ),
    Member(
      userId: 'u-dadi',
      name: 'দাদি',
      role: FamilyRole.member,
      avatarIndex: 1,
    ),
    Member(
      userId: 'u-tanvir',
      name: 'তানভীর',
      role: FamilyRole.viewer,
      avatarIndex: 2,
    ),
  ];

  @override
  Stream<List<Member>> watchMembers(String familyId) async* {
    yield _members;
  }

  @override
  Future<FamilyInfo> current() async =>
      const FamilyInfo('f-rahim', 'রহিম পরিবার', 'member');

  @override
  Future<void> refresh(String familyId) async {}
}

void main() {
  goldenScreen(
    '2_buzz',
    const BuzzScreen(),
    overrides: [
      familyRepositoryProvider.overrideWithValue(_BoardFamily()),
      myUserIdProvider.overrideWith((ref) async => 'u-mitu'),
    ],
  );
}
