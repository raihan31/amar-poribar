import 'package:amar_poribar/data/api/family_api.dart';
import 'package:amar_poribar/domain/models/role.dart';
import 'package:amar_poribar/features/family/data/member_admin_repository.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../data/api/api_test_helpers.dart';

void main() {
  test('pending invites map the wire shape', () async {
    final r = Recorder([
      {
        'id': 'i1',
        'role': 'viewer',
        'createdBy': kId,
        'createdAt': kTime,
        'expiresAt': '2026-11-15T04:00:00.000Z',
        'forPhoneMasked': '01798***432',
      },
    ]);
    final list = await ApiMemberAdminRepository(FamilyApi(r.transport()))
        .pendingInvites('f1');
    expect(r.url, '/v1/families/f1/invites');
    expect(list.single.role, FamilyRole.viewer);
    expect(list.single.phone, '01798***432');
    expect(list.single.daysLeft(DateTime.utc(2026, 11, 9, 4)), 6);
  });

  test('phone invite posts {phone, role}', () async {
    final r = Recorder({'id': 'i1', 'token': 'abc'}, status: 201);
    await ApiMemberAdminRepository(FamilyApi(r.transport()))
        .invitePhone('f1', '01712345678', FamilyRole.member);
    expect(r.method, 'POST');
    expect(r.url, '/v1/families/f1/invites');
    expect(r.sent, {'phone': '01712345678', 'role': 'member'});
  });

  test('link invite posts no phone and returns the app join URL', () async {
    final r = Recorder({'id': 'i1', 'token': 'abc'}, status: 201);
    final link = await ApiMemberAdminRepository(FamilyApi(r.transport()))
        .inviteLink('f1', FamilyRole.member);
    expect(r.sent, {'role': 'member'});
    expect(link, 'https://amarporibar.app/join/abc');
  });

  test('role change, removal and transfer hit the contract routes', () async {
    final r = Recorder(<String, Object?>{});
    final repo = ApiMemberAdminRepository(FamilyApi(r.transport()));
    await repo.changeRole('f1', 'u2', FamilyRole.viewer);
    expect([
      r.method,
      r.url,
      r.sent,
    ], [
      'PATCH',
      '/v1/families/f1/members/u2',
      {'role': 'viewer'},
    ]);
    await repo.remove('f1', 'u2');
    expect([r.method, r.url], ['DELETE', '/v1/families/f1/members/u2']);
    await repo.transferOwnership('f1', 'u3');
    expect([
      r.method,
      r.url,
      r.sent,
    ], [
      'POST',
      '/v1/families/f1/transfer-ownership',
      {'toUserId': 'u3'},
    ]);
  });
}
