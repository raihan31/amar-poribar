# Runbook: personal data breach

Applies to any confirmed or suspected loss, leak, or unauthorised access to personal data (SRS §11.4, NFR-07). Checked for existence by `node tools/check-docs.mjs`; headings, referenced environment variables and referenced commands are checked by `pnpm check:runbooks` (runs in CI).

Roles: **incident lead** (the product owner unless delegated), **engineer on call**, **contact for the regulator** (the product owner). Write every decision and time into the incident log as you go.

## Detect

1. Review the **audit log** (`admin` module): `GET /admin/v1/audit` filtered by time window, staff id or family. Look for staff actions outside working hours, bulk exports, repeated `family.read` on one family, failed 2FA bursts.
2. Review health and metrics (`GET /health`, `GET /ready`, `/metrics`): spikes in 401/403 rates, OTP request rate, refresh-token reuse (`session_family_revoked` events), unusual egress or object-storage read counts.
3. Collect reports from users or staff (support inbox) and alerts from the hosting provider.
4. Triage: is personal data (phone numbers, names, transactions, messages, voice notes, video) possibly exposed to someone who should not have it? If yes or unsure, open an incident and continue. Do not wait for certainty.

## Contain

Do the smallest action that stops the exposure, then widen. Do step 1 first.

1. **Preserve evidence** before any destructive change. Run from a trusted machine and store output in a restricted folder `incident-YYYYMMDD/`, recording the SHA-256 of each file:

   ```bash
   mkdir -p incident-$(date +%Y%m%d) && cd incident-$(date +%Y%m%d)
   docker compose logs --since "2026-01-01T00:00:00" api > api.log
   psql "$DATABASE_URL" -c "\copy (SELECT * FROM admin.audit_log WHERE at >= now() - interval '7 days' ORDER BY at) TO 'audit.csv' CSV HEADER"
   psql "$DATABASE_URL" -c "\copy (SELECT id, user_id, created_at, last_used_at, revoked_at FROM identity.sessions WHERE last_used_at >= now() - interval '7 days') TO 'sessions.csv' CSV HEADER"
   pg_dump "$DATABASE_URL" -Fc -f forensic.dump
   sha256sum * > SHA256SUMS
   ```

   Also keep the deployed image digest, the configuration (secrets removed) and object-storage access logs.

2. **Revoke all sessions** with the exact command `pnpm admin:cli revoke-all-sessions`. It calls `identity.revokeAllSessions` and revokes staff sessions too. For one user only, call `identity.revokeAllSessions` for that user through the console, or run `UPDATE identity.sessions SET revoked_at = now() WHERE user_id = '<id>' AND revoked_at IS NULL;`. Record the row count.
3. **Rotate signing keys.** Generate each new value with `openssl rand -base64 48`, set it in the secret store and redeploy the API:
   - `JWT_SECRET` invalidates every family access token at once.
   - `STAFF_JWT_SECRET` invalidates every staff token (must differ from `JWT_SECRET`).
   - `TURN_SECRET` invalidates TURN credentials for video calls.
4. **Rotate other secrets** that may be exposed: database password (`DATABASE_URL`), `STORAGE_ACCESS_KEY` and `STORAGE_SECRET_KEY`, `SMS_API_KEY`.
5. **Disable features** through `FEATURE_FLAGS` (for example `FEATURE_FLAGS=comms.video=off,privacy.export=off`) and redeploy. Disable the staff account (or all staff access) if the cause is a staff account.
6. **Block the source** (IP, key, account) at the edge or firewall.

## Assess

1. Fill in the incident log: when it started and was found, whether it is still happening.
2. Record the data types involved (phone, name, transaction amounts, messages, media) and whether data was readable or encrypted.
3. Count affected people and families using `GET /admin/v1/audit` and the `sessions.csv` export.
4. Record who may have seen the data and the likely harm. The incident lead decides within 24 hours of confirmation whether the harm threshold is met and records the reasoning.

## Notify regulator (72 hours)

The Personal Data Protection Ordinance 2025 requires notifying the regulator of a breach likely to harm people. Confirm the exact deadline and format against the current text and guidance, because this runbook cannot replace legal advice.

1. Within 72 hours of becoming aware, notify the regulator: what happened, data types and approximate counts, likely consequences, measures taken, contact person.
2. Use the product owner's approved templates, not the incident chat. Include no more personal data than needed.
3. Within 7 days, send an update with the final scope and the fix.
4. Save copies of everything sent in the incident folder.

## Notify users

1. As soon as the risk is understood, tell affected users in Bangla by push and in-app inbox, and by SMS if push is not possible.
2. Say what happened, what data, what we did and what they should do (for example be careful with calls claiming to be from us).
3. Use the approved templates and save copies.

## Recover

1. Deploy the fix and confirm with a test that reproduces the original path and now fails.
2. Re-enable `FEATURE_FLAGS` entries one at a time, watching `/metrics` and `GET /admin/v1/audit`.
3. Users whose sessions were revoked sign in again; the app shows its session-expired screen (`F6`).
4. Confirm old secrets are revoked everywhere.

## Review

1. Complete the incident log and store it with the evidence.
2. Write the root cause in plain words; add a regression test or alert.
3. Update the record of processing (FR-PRIV-07) and the privacy policy if processing changed.
4. Hold a blameless review within 14 days and add follow-up tasks to the backlog.
5. Update this runbook with anything that was unclear or slow.
