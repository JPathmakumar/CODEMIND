# CODEMIND API administration and email setup

The Express API and Prisma/PostgreSQL database remain authoritative for authentication, roles, sessions, AI usage, and administrative actions. Supabase Auth is not part of this flow.

## Database rollout

The administration schema change is in `prisma/migrations/20261221120000_admin_session_audit`. It adds role/status fields with existing-user-safe defaults, session activity/device metadata, pending email-change token metadata, an append-only audit table (allowing only foreign-key nulling when a referenced user is deleted), and AI request metrics.

The official team-members schema is a separate additive migration at `prisma/migrations/20261222120000_official_team_members`. It creates team membership/invitation enums, tables, indexes, and user foreign keys; it does not update or delete existing users, passwords, sessions, workspaces, repositories, GitHub connections, or conversations. Review that migration SQL and obtain explicit approval before applying it. `db:migrate` deploys every pending migration for the configured `DATABASE_URL`; it is never run automatically by the app.

Before deploying, take and verify a PostgreSQL backup, review the SQL, and run migrations only against the intended database:

```powershell
cd C:\Users\proje\Downloads\CodeMind
npm.cmd run db:generate -w apps/api
npm.cmd run db:migrate -w apps/api
npm.cmd run build -w apps/api
```

`db:migrate` applies pending migrations to the `DATABASE_URL` configured for the API. Confirm the target database and deployment environment before running it. No reset, seed, or migration is run automatically.

## Super administrator bootstrap

The bootstrap targets only `pathmakumarjonathan@gmail.com`. If that account does not exist yet, create it through normal signup using a new, unique password of at least 12 characters, then verify the address. If it already exists, bootstrap does not reset or replace its password. The account must have a password set and a verified email.

After confirming that the API's `DATABASE_URL` points to the intended database, run:

```powershell
cd C:\Users\proje\Downloads\CodeMind
npm.cmd run admin:bootstrap -w apps/api
```

The interactive script requires you to type the owner email and re-enter the account's existing password through a hidden terminal prompt. It verifies the password but never prints, stores, or changes it. Only after both checks does it set the owner account to `SUPER_ADMIN` and `ACTIVE`, preserving every other account; the role/status update and audit record are written together. An unverified or passwordless owner account is refused. The script prints the immutable database user ID after success.

Copy that ID into `PLATFORM_OWNER_USER_ID` in the API server's environment/secrets manager and restart or redeploy the API. Keep `PLATFORM_OWNER_EMAIL=pathmakumarjonathan@gmail.com` set as well. The ID is the stable protection key if the owner later verifies a new email address. Do not set this value in web or Expo client configuration. The owner is protected from account deletion, demotion, and suspension by the API.

Do not grant roles with direct SQL or by editing a user record manually. Admin API changes require an authenticated Super Admin, password reauthentication, rate limiting, and audit records. Admin routes become available after the additive migration has been applied:

- `GET /api/admin/overview`
- `GET /api/admin/sessions`
- `PATCH /api/admin/sessions/:id/revoke`
- `GET /api/admin/users`
- `PATCH /api/admin/users/:id`
- `POST /api/admin/users/:id/revoke-sessions`
- `GET /api/admin/projects`
- `GET /api/admin/ai/usage`
- `GET /api/admin/system/health`
- `GET /api/admin/audit`

Sessions expire after seven days and are considered idle after 30 minutes by default. `SESSION_IDLE_TIMEOUT_MINUTES` accepts values from 5 through 240. Activity timestamps are written at most once per minute per active session. Revoked or suspended sessions are rejected by shared authentication middleware.

## Transactional email and account verification

1. In Resend, add a domain you control and publish the exact DNS records Resend provides. Wait until the domain is verified; configure SPF/DKIM and a DMARC policy according to your domain's email policy.
2. Create a Resend API key with permission to send mail. Store it only in the API server's environment/secrets manager.
3. Configure the API environment:

```dotenv
RESEND_API_KEY=re_...                  # API server only
EMAIL_FROM="CODEMIND <auth@yourdomain.com>" # Address on the verified Resend domain
APP_BASE_URL=https://app.example.com   # Public web origin for auth links
WEB_ORIGIN=https://app.example.com     # Exact web origin allowed by API CORS
MOBILE_ORIGIN=codemind://app           # Must match the Expo app origin
PLATFORM_OWNER_EMAIL=pathmakumarjonathan@gmail.com
PLATFORM_OWNER_USER_ID=                 # Fill in from successful bootstrap
```

Set `APP_BASE_URL` to the canonical public web origin (no trailing slash). Set the API's `WEB_ORIGIN` to the exact deployed web origin. For Expo builds, set `EXPO_PUBLIC_APP_ORIGIN` to the same value as API `MOBILE_ORIGIN` (the default is `codemind://app`); `EXPO_PUBLIC_API_URL` is the public API URL and is not a secret. `AUTH_EMAIL_FROM` is an optional backwards-compatible sender fallback; use `EMAIL_FROM` for new deployments. `SESSION_IDLE_TIMEOUT_MINUTES` is unrelated and optional.

Restart/redeploy the API after changing server environment variables. Never put `RESEND_API_KEY` in web or Expo variables. Test with an account you control: register and follow verification; request a resend from sign-in while unverified; use Forgot password and follow the reset link; then request an email change from account settings and verify the link sent to the new address. The Expo email includes an app deep link for verification/reset; web links remain available. Reset and change links expire; tokens are stored as hashes and accepted once only.

Registration creates an unverified `USER` account and requires a display name and a 12-character-minimum password; public signup never assigns administrator roles based on email. Verification, resend, password-reset, and email-change tokens are cryptographically random, stored as hashes, expire, and are single-use. Email changes require the current password and do not replace the account address until the new address is verified. Password reset revokes the user's existing sessions. Failed or unavailable Resend delivery returns an error to the client and does not report that an email was sent.

## Official CODEMIND team

Team membership is separate from ordinary user accounts. Public registration remains unchanged; a normal account does not gain internal access unless it accepts an owner-created invitation. Configure `TEAM_INVITATION_CODE_SECRET` with a stable, random value containing at least 32 bytes in the API server's secret manager. For example, generate a value locally with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"` and transfer it directly to the secret manager. Never configure it in web or Expo client variables. Rotating it invalidates setup codes on pending invitations.

After the team migration has been explicitly approved and applied, an active permanent owner or team `ADMIN` can manage members using the Members page in the web Super Admin area or the existing Expo app's Admin area. The API endpoints are:

- `GET /api/team/members` — members, invitations, and team audit history; supports `search`, `role`, `status`, `invitationStatus`, `sort`, and `limit` query parameters.
- `POST /api/team/invitations` — create an invitation; returns the six-digit setup code once after successful email delivery.
- `DELETE /api/team/invitations/:id` — revoke an unused invitation.
- `POST /api/team/invitations/:id/replace` — revoke/replace a pending invitation and return the replacement code once after delivery.
- `PATCH /api/team/members/:id` — update an active member's team role/status; `REMOVED` preserves membership history.
- `POST /api/team/accept` — accept an invitation on web or mobile. A new account chooses a password (minimum 12 characters); an existing verified account must confirm its current password. Existing passwords are never replaced.

The permanent owner is derived from `PLATFORM_OWNER_USER_ID` (preferred) or the configured owner email and is presented as `OWNER`; the owner is not managed as an ordinary membership. The owner alone can grant or revoke team `ADMIN` access. Team roles are `ADMIN`, `DEVELOPER`, `MODERATOR`, and `TEAM_MEMBER`; they do not grant platform `SUPER_ADMIN` privileges. Team writes require password reauthentication and are audited. Invitation codes are cryptographically random, HMAC-hashed at rest, tied to one email, expire after 24 hours, are single-use, and allow at most five incorrect attempts per invitation. Acceptance is additionally rate-limited by IP. The code is shared privately by the owner; it is deliberately not included in invitation email, links, or member-list responses.

The web invitation link opens `/team-accept`; Expo invitation links open `codemind:///team-accept`. Both require the invitation ID, invited email, password as applicable, and privately shared setup code. Resend must be configured and available before invitations can be issued; failed delivery revokes the pending invitation and returns an error rather than claiming success.

## Optional Supabase readiness

Supabase is not required and does not replace CODEMIND authentication or Prisma/PostgreSQL. Configure only public values in Expo:

```dotenv
EXPO_PUBLIC_SUPABASE_URL=
EXPO_PUBLIC_SUPABASE_ANON_KEY=
```

The API may optionally read:

```dotenv
SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
```

The public status endpoint is `GET /api/supabase/status`. The API health response includes Supabase status. Status can be `not_configured`, `configured` (with `?probe=false`), `connected`, or `connection_failed`; Supabase remains optional and does not determine overall API health. The service-role key is server-only. See [SUPABASE_SETUP.md](../../SUPABASE_SETUP.md).

Optional Supabase private Storage uses the server-only service-role key through authenticated CODEMIND API routes: `POST /api/supabase/storage/upload`, `POST /api/supabase/storage/signed-url`, and `DELETE /api/supabase/storage`. Create the private `codemind-private` bucket manually before using these routes. See [SUPABASE_SETUP.md](../../SUPABASE_SETUP.md) for limits and access controls.

## Admin data limitations

- Live status is based on actual database session records and recent authenticated activity; it is not inferred from registered users.
- AI request metrics cover NEXUS operations instrumented by this API. Token counts and general API request volume are not collected.
- System health reports only measurements the API can obtain; web/mobile reachability and background-job status are explicitly reported as unmeasured/not configured.
- The project page exposes workspace and repository metadata only, not private repository contents.
- Email verification and reset delivery have not been tested until a real Resend key and verified sender are configured. Hardware access is not implied by these server-side features.
