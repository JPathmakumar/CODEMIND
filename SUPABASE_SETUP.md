# Supabase setup

Supabase is optional. CODEMIND continues to use its existing Express authentication, PostgreSQL database, Prisma models, sessions, and authorization when Supabase is not configured. Supabase is not a replacement for CODEMIND login.

## 1. Create a project

1. Create a project in Supabase.
2. Wait for the project database and API endpoints to become healthy.
3. Open **Project Settings > API**.
4. Copy the **Project URL**.
5. Copy the **anon/public** key.

Do not copy or paste the secret service-role key into a chat, client configuration, or Git commit.

## 2. Configure Expo

Update `apps/mobile/.env`:

```dotenv
EXPO_PUBLIC_API_URL=http://<pc-lan-ip>:4000/api
EXPO_PUBLIC_APP_ORIGIN=codemind://app
EXPO_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=<anon-public-key>
```

Restart Expo after changing this file:

```powershell
npx expo start --clear
```

The existing Expo app initializes the public Supabase client only when both public values are present and valid. It does not use Supabase Auth as a CODEMIND login provider.

## 3. Configure the API

Update `apps/api/.env` only if the server should report and optionally use the public or service-side Supabase configuration:

```dotenv
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_ANON_KEY=<anon-public-key>
# Optional. Server-side use only.
SUPABASE_SERVICE_ROLE_KEY=
```

Restart the API after changing server configuration:

```powershell
npm.cmd run dev:api
```

The service-role key is never returned by `/api/health`, `/api/supabase/status`, or admin endpoints. It must never be placed in `EXPO_PUBLIC_*` or `VITE_*` variables.

## 4. Web configuration

The web application does not need a Supabase JavaScript client for existing CODEMIND functionality. Do not add one unless a later feature explicitly requires it.

## 5. Test connectivity

Public status:

```powershell
curl http://localhost:4000/api/supabase/status
```

Status values:

- `not_configured`: URL and anon key are absent.
- `connection_failed`: URL/key are invalid or the service cannot be reached.
- `connected`: the Supabase public settings endpoint responded successfully.

The administrator system-health page also reports Supabase status. Do not treat configured environment variables as proof of connectivity.

## 6. Dashboard settings

No SQL migration, table, bucket, policy, or Realtime publication is created automatically. Before enabling features:

- Configure API keys under **Project Settings > API**.
- Enable only the Auth providers needed for a future explicit integration.
- Add Row Level Security and policies before storing private user data.
- Configure Storage buckets and upload policies explicitly.
- Enable Realtime only for channels that have server-enforced authorization.

Optional features do not affect existing CODEMIND authentication or Prisma/PostgreSQL ownership.

## 7. Physical Android testing

Use the reachable PC LAN address, not `localhost`, for a physical phone:

```powershell
Get-NetIPAddress -InterfaceAlias Wi-Fi -AddressFamily IPv4
```

Set `EXPO_PUBLIC_API_URL=http://<pc-lan-ip>:4000/api`. Windows Firewall must allow the private-network API port. Expo Go can run existing JavaScript features; a development build is required for native capabilities or callback behavior that Expo Go does not support.
