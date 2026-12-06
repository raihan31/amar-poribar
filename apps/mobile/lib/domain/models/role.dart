/// A member's role in a family, as the server names it (SRS FR-FAM-03).
enum FamilyRole {
  owner,
  admin,
  member,
  viewer;

  /// Reads the wire value; anything unknown is the least privileged role.
  static FamilyRole fromWire(String? value) => FamilyRole.values.firstWhere(
        (r) => r.name == value,
        orElse: () => FamilyRole.viewer,
      );

  /// Higher means more privileged.
  int get rank => switch (this) {
        FamilyRole.owner => 3,
        FamilyRole.admin => 2,
        FamilyRole.member => 1,
        FamilyRole.viewer => 0,
      };

  bool get canManageMembers => rank >= FamilyRole.admin.rank;
  bool get canEditAll => rank >= FamilyRole.admin.rank;
  bool get canWriteLedger => rank >= FamilyRole.member.rank;

  // B4 member management (T-MOB-47), ported from apps/api `families/domain/roles.ts`.

  /// Whether this role may give [target] to someone: only an Owner creates Admins, Owner/Admin
  /// assign Member and Viewer, and nobody assigns Owner (that is a transfer, FR-FAM-07).
  bool canAssignRole(FamilyRole target) => switch (target) {
        FamilyRole.owner => false,
        FamilyRole.admin => this == FamilyRole.owner,
        _ => rank >= FamilyRole.admin.rank,
      };

  /// Whether this role may change or remove a member who now holds [current]: the Owner is
  /// never managed, Admins only by the Owner, everyone else by Owner/Admin.
  bool canManageMember(FamilyRole current) => switch (current) {
        FamilyRole.owner => false,
        FamilyRole.admin => this == FamilyRole.owner,
        _ => rank >= FamilyRole.admin.rank,
      };
}
