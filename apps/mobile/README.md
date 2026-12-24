# CODEMIND Mobile

Expo Router application for Android and iOS. The existing Express API remains the authoritative business-logic and authorization layer.

## Run on Windows

Start the existing PostgreSQL container before the API (it uses a persistent Docker volume; do not remove or recreate it). The API expects PostgreSQL at `localhost:5432`:

```powershell
cd C:\Users\proje\Downloads\CodeMind
docker start codemind-postgres
npm run dev:api
```

In a second terminal, start Expo:

```powershell
cd C:\Users\proje\Downloads\CodeMind
npm run dev:mobile -- --lan
```

Press `a` to open an Android emulator. The local developer setup currently uses `http://10.0.0.162:4000/api` in the ignored `apps/mobile/.env`; replace that address if the computer's Wi-Fi LAN IP changes. Find it with:

```powershell
Get-NetIPAddress -InterfaceAlias Wi-Fi -AddressFamily IPv4
```

For a physical device, the phone and computer must use the same trusted Wi-Fi network. If Windows Firewall blocks access, set that network to **Private** and run an elevated PowerShell to add a private-profile-only API rule:

```powershell
Set-NetConnectionProfile -InterfaceAlias "Wi-Fi" -NetworkCategory Private
New-NetFirewallRule -DisplayName "CODEMIND API (private LAN)" -Direction Inbound -Protocol TCP -LocalPort 4000 -Action Allow -Profile Private
```

Do not open port 4000 on public networks. Configure the API's `MOBILE_ORIGIN` to match `EXPO_PUBLIC_APP_ORIGIN`; the development default is `codemind://app`. Expo embeds `EXPO_PUBLIC_API_URL` into the bundle, so restart Metro after changing `apps/mobile/.env`.

The Android emulator default is `http://10.0.2.2:4000/api`; the iOS simulator default is `http://localhost:4000/api`. For a deployed API, use its HTTPS base URL ending in `/api`. Physical-device development requires the phone and computer to reach the same API host. Never put API, GitHub, AI provider, database, or service-role credentials in `EXPO_PUBLIC_*` variables.

## Authentication and OAuth

The app reuses CODEMIND registration, email verification, password reset, profile, and session endpoints. Web continues to use its existing HttpOnly session cookie. Native login requests an opaque CODEMIND session identifier, stores it only in Expo SecureStore, and sends it as a bearer credential to the same server session middleware. Password reset and verification emails contain an app link and the existing web fallback.

Email changes are available in mobile Settings and require the current account password. The new address remains pending until its verification link is opened; passwordless GitHub accounts must first set a password under Security. Configure Resend and the API email variables as described in [the API setup guide](../api/README.md).

Official CODEMIND team members use the existing app's Admin area for team management. Team invitations open the Expo `team-accept` route; members enter the invitation email and six-digit setup code shared privately by the owner, then set a password if they do not already have a verified account. The code is never embedded in the invitation link or email. The API enforces team permissions and keeps the invitation-code secret and Resend credentials server-side. The API's additive team migration must be approved and applied before these screens can load team data.

Native GitHub linking opens the existing GitHub OAuth flow in a browser session. OAuth state is signed by the API, tied to the authenticated CODEMIND user, and returns only a connection result to the app; GitHub credentials remain encrypted on the server. Use a development build (not Expo Go) to test the `codemind:///github/connected` callback. Set API `MOBILE_GITHUB_REDIRECT_URI` to that exact URI and keep `GITHUB_CLIENT_SECRET` and `GITHUB_OAUTH_STATE_SECRET` on the API only.

For production, set API `MOBILE_ORIGIN` to the exact value of `EXPO_PUBLIC_APP_ORIGIN`. The API separately allows the native write origin; web cookie and OAuth behavior remain unchanged.

## Optional Supabase configuration

Supabase does not replace CODEMIND authentication. Add only the public Project URL and anon key to `apps/mobile/.env`:

```dotenv
EXPO_PUBLIC_SUPABASE_URL=
EXPO_PUBLIC_SUPABASE_ANON_KEY=
```

Restart Expo after editing the file. The app initializes one public client only through `src/api/supabase.ts`, and protected data remains on the CODEMIND API. If credentials are absent or invalid, the app keeps CODEMIND login and API behavior available. Never add `SUPABASE_SERVICE_ROLE_KEY` to Expo variables. See [SUPABASE_SETUP.md](../../SUPABASE_SETUP.md).

## Implemented mobile features

- Login, registration, email verification, password reset, session restoration, and logout.
- Dashboard with account status, workspaces, and recent NEXUS conversations.
- NEXUS conversation history, repository context, complete request/response messages, code highlighting, copy, and retry-safe message IDs. The existing API does not provide streaming, so replies arrive as complete messages.
- Standalone workspace creation and archive; owner-scoped repository listing/import.
- Recursive paginated workspace and repository file browsing, file creation/edit/rename/delete, a touch-friendly editor, highlighted code view, Vercel Sandbox commands, synchronization, and preview launch.
- GitHub account linking/disconnecting with confirmation, repository browsing/import, branches, recent commits, and synchronized file contents.
- Account profile and verified email change, theme, editor preferences, supported AI provider/model settings and connection test, password and active-session management, data export, and logout. Unsupported billing, 2FA, and notification controls are not fabricated.

Workspace file listings follow the API's pagination cursors recursively. The UI reports API exclusions and current limits: workspace editor files are limited to 1 MB; sandbox synchronization is limited to 4,000 files, 25 MB total, and 2 MB per file. Credential files, generated directories, and binary files are excluded according to the existing server policy. Each terminal command runs at the sandbox workspace root in a fresh shell. Sandbox networking remains deny-all by default.

## Supabase setup status and safe connection steps

No Supabase project credentials are configured. The official Supabase JavaScript SDK is installed, but the mobile app creates a public client only when `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` are both set. That optional client disables session persistence and does not replace CODEMIND authentication. The app continues to call the existing Express API for all protected data. Supabase Auth is not enabled, and no duplicate user, project, workspace, or conversation tables are created. The existing Prisma PostgreSQL schema and `PrismaPg` adapter can use a PostgreSQL connection URL, but no production connection has been changed or tested.

To prepare a separate staging environment:

1. Create a Supabase project and choose a region. Retain the database password in a server-side secret manager.
2. In the Supabase dashboard, copy the PostgreSQL **session pooler** connection string suitable for a long-running Express API. Configure it as `DATABASE_URL` only in a separate staging API environment after reviewing network/TLS requirements. The API's `src/lib/prisma.ts` passes this value to the PostgreSQL adapter.
3. Keep the existing Prisma schema and CODEMIND API authorization. Do not enable Supabase Auth or expose tables directly to the mobile application. Verify schema compatibility and take a verified backup before any separately approved data migration or database cutover.
4. The current API does not consume `DIRECT_URL`; there is no dedicated Prisma CLI connection configuration in this workspace. Do not assume that setting it alone configures migrations.
5. Supabase Storage is not enabled: workspaces are persisted in the existing database and GitHub source copies are stored by the API. Moving either is a data migration and needs a separately approved plan and backup. Realtime is also intentionally not enabled because no safe, necessary private-data channel exists yet.
6. `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` are optional public-client values. The app initializes them through `src/api/supabase.ts`, but never treats Supabase as the CODEMIND login authority. Never put `SUPABASE_SERVICE_ROLE_KEY`, database credentials, AI keys, or GitHub tokens in the mobile app.

No migration, production database switch, Storage upload, or Realtime publication is performed by this app setup.
