# Erase contract (T-PRIV-04, FR-PRIV-04, AC-28)

What "erase" means in each module. Each module registers its erase hook with `ctx.privacyHooks.registerEraseHook`;
the `privacy` module runs them (`erasure.ts`) and stores the returned counts in `privacy.erase_progress`.
`erase-coverage.db.test.ts` seeds one user with data in every module, runs a real erasure, and asserts each row.
The "deleted user" id is `DELETED_USER_ID` from `@amar-poribar/shared` (`00000000-0000-0000-0000-000000000000`).

| Module                | Delete                                                                                                                        | Redact or anonymise                                                                                                                    | Keep                                                        |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| identity              | sessions, devices, consents, OTP challenges and SMS receipts for the phone                                                    | `users` row: phone replaced by `erased:{uuid}`, name null, locale default                                                              | the `users.id` (so foreign ids stay valid) with `erased_at` |
| families              | memberships of the user; invites created by or sent to the user                                                               | orphan rules FR-FAM-08; `accepted_by` of other invites becomes the sentinel                                                            | families and other members                                  |
| ledger                | merchant rules created by the user (no such table yet); private transactions created by the user; attachments of private ones | `transactions.created_by` and `paid_by_user_id` set to the sentinel for non-private ones; `accounts.owner_user_id` set to the sentinel | non-private transactions and their amounts                  |
| budgeting / recurring | nothing                                                                                                                       | `recurring_templates.created_by` sentinel (budgeting has no user column)                                                               | budgets and templates                                       |
| ai                    | nothing                                                                                                                       | `ai_usage` has no user id                                                                                                              | summaries (aggregates)                                      |
| comms                 | messages' bodies (set null), media files, nudges as sender or recipient, conversation memberships, presence                   | `meta.sender_erased=true`; the text preview in undelivered-or-recent `comms.MessageSent.v1` outbox rows is blanked                     | message ids and order; group conversations                  |
| notifications         | `inbox_items`, `preferences`                                                                                                  | none                                                                                                                                   | `delivery_stats` (aggregates)                               |
| shopping              | items added by the user are kept (no tables yet)                                                                              | `added_by` sentinel                                                                                                                    | lists                                                       |
| lending               | dhar entries and repayments created by the user (no tables yet)                                                               | none                                                                                                                                   | entries created by others                                   |
| billing               | nothing deleted                                                                                                               | `payments.created_by` sentinel (no such table yet)                                                                                     | invoices and payments (legal record)                        |
| privacy               | export files                                                                                                                  | request `meta` keeps counts                                                                                                            | request records (no personal data)                          |
| admin                 | none                                                                                                                          | audit entries keep staff ids (not family members); family ids stay                                                                     | audit log (append-only)                                     |

## Decisions

- Modules without a user-linked column or table today (budgeting, ai, billing, shopping, lending, admin) register no
  hook; the rule for them is a no-op. When one gains such a column its owner adds the hook and a row to the coverage test.
- The phone placeholder stays `erased:{uuid}` (existing identity behaviour and tests), not `deleted:{uuid}`.
- Orphan rules (FR-FAM-08): if the erased owner leaves no other owner, the oldest admin becomes owner, else the oldest
  member, else the oldest viewer. A family with no member left is deleted at once (the 30 day grace already passed)
  and `families.FamilyDeleted.v1` makes ledger remove its rows and receipts.
- Hook order: the identity hook runs last, and only after every other module reported done, because the families
  hook reads the user's phone to find invites sent to it (`erasure.ts`, `runHooks`).
