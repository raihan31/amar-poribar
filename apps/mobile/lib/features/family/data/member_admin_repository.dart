import '../../../data/api/api_exception.dart';
import '../../../data/api/family_api.dart';
import '../../../domain/models/role.dart';

/// Where shared invite links point (T-MOB-47 step 6).
const kJoinLinkBase = 'https://amarporibar.app/join/';

/// An invite nobody has accepted yet (B4 dashed row).
class PendingInvite {
  const PendingInvite({
    required this.id,
    required this.role,
    required this.expiresAt,
    this.phone,
  });

  final String id;
  final FamilyRole role;
  final DateTime expiresAt;

  /// Masked or formatted number for phone invites; null for link invites.
  final String? phone;

  /// Whole days left, at least 0.
  int daysLeft(DateTime now) {
    final d = expiresAt.difference(now);
    return d.isNegative ? 0 : (d.inHours / 24).ceil();
  }
}

/// Owner/Admin actions on the পরিবার tab (FR-FAM-02, -03, -07, -10). Errors are
/// [ApiException]s; `plan_member_limit` means the plan is full.
abstract class MemberAdminRepository {
  /// Pending invites; empty for roles that may not see them.
  Future<List<PendingInvite>> pendingInvites(String familyId);

  /// Invites [phone] (`POST /invites {phone, role}`).
  Future<void> invitePhone(String familyId, String phone, FamilyRole role);

  /// Creates a 7-day link (`POST /invites {role}`) and returns the URL to share.
  Future<String> inviteLink(String familyId, FamilyRole role);

  Future<void> changeRole(String familyId, String userId, FamilyRole role);

  Future<void> remove(String familyId, String userId);

  Future<void> transferOwnership(String familyId, String toUserId);
}

/// Real implementation over [FamilyApi].
class ApiMemberAdminRepository implements MemberAdminRepository {
  ApiMemberAdminRepository(this.api);
  final FamilyApi api;

  @override
  Future<List<PendingInvite>> pendingInvites(String familyId) async {
    final rows = await api.invites(familyId);
    return [
      for (final j in rows)
        PendingInvite(
          id: j['id'] as String,
          role: FamilyRole.fromWire(j['role'] as String?),
          expiresAt: DateTime.parse(j['expiresAt'] as String),
          phone: j['forPhoneMasked'] as String?,
        ),
    ];
  }

  @override
  Future<void> invitePhone(String familyId, String phone, FamilyRole role) =>
      api.invite(familyId, {'phone': phone, 'role': role.name});

  @override
  Future<String> inviteLink(String familyId, FamilyRole role) async {
    final j = await api.invite(familyId, {'role': role.name});
    return '$kJoinLinkBase${j['token']}';
  }

  @override
  Future<void> changeRole(String familyId, String userId, FamilyRole role) =>
      api.changeRole(familyId, userId, role.name);

  @override
  Future<void> remove(String familyId, String userId) =>
      api.removeMember(familyId, userId);

  @override
  Future<void> transferOwnership(String familyId, String toUserId) =>
      api.transferOwnership(familyId, toUserId);
}

/// In-memory version for tests and goldens: one pending phone invite with 6 days left on
/// 2026-11-09 (the board). Set [memberLimitReached] to make invites fail with
/// `plan_member_limit`. Every call is recorded in [calls].
class FakeMemberAdminRepository implements MemberAdminRepository {
  FakeMemberAdminRepository({
    this.memberLimitReached = false,
    List<PendingInvite>? invites,
  }) : invites = invites ??
            [
              PendingInvite(
                id: 'inv-1',
                role: FamilyRole.member,
                expiresAt: DateTime.utc(2026, 11, 15, 4),
                phone: '০১৭৯৮ ৭৬৫ ৪৩২',
              ),
            ];

  bool memberLimitReached;
  final List<PendingInvite> invites;
  final List<String> calls = [];

  void _limit() {
    if (memberLimitReached) {
      throw ApiException(
        403,
        'Member limit reached',
        code: 'plan_member_limit',
      );
    }
  }

  @override
  Future<List<PendingInvite>> pendingInvites(String familyId) async =>
      List.of(invites);

  @override
  Future<void> invitePhone(
    String familyId,
    String phone,
    FamilyRole role,
  ) async {
    calls.add('invitePhone $phone ${role.name}');
    _limit();
  }

  @override
  Future<String> inviteLink(String familyId, FamilyRole role) async {
    calls.add('inviteLink ${role.name}');
    _limit();
    return '${kJoinLinkBase}tok123';
  }

  @override
  Future<void> changeRole(
    String familyId,
    String userId,
    FamilyRole role,
  ) async =>
      calls.add('changeRole $userId ${role.name}');

  @override
  Future<void> remove(String familyId, String userId) async =>
      calls.add('remove $userId');

  @override
  Future<void> transferOwnership(String familyId, String toUserId) async =>
      calls.add('transferOwnership $toUserId');
}
