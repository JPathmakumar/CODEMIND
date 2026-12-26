# Supabase setup

Supabase is an optional integration. CODEMIND login, sessions, authorization, and application data remain on the existing Express API and Prisma/PostgreSQL database. Supabase Auth is not used, and this setup does not migrate data or apply database changes.

## API configuration

1. In the Supabase dashboard, open **Project Settings > API** (or **API Keys**, depending on the dashboard version).
2. Copy the **Project URL** and the public **anon/publishable** key.
3. Open `apps/api/.env` locally and add or update these entries, preserving all other existing values:

   ```dotenv
   SUPABASE_URL=https://<project-ref>.supabase.co
   SUPABASE_ANON_KEY=<public-anon-or-publishable-key>
   SUPABASE_SERVICE_ROLE_KEY=<server-side-service-role-secret>
   SUPABASE_STORAGE_BUCKET=codemind-private
   ```

   `SUPABASE_SERVICE_ROLE_KEY` is needed only for the API-mediated Storage routes. Find the service-role/secret key in the same dashboard API settings. It bypasses Storage RLS, so it must remain only in the API's local/server environment or a server-side secret manager. Never put it in Git, chat, `apps/web`, `VITE_*`, `apps/mobile`, or any `EXPO_PUBLIC_*` variable.
4. Restart the API:

   ```powershell
   Set-Location C:\Users\proje\Downloads\CodeMind
   npm run dev:api
   ```

The API reads only `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and the optional server-only `SUPABASE_SERVICE_ROLE_KEY`; Expo variables do not configure the API.

## Mobile public client

The existing Expo app has an optional Supabase public SDK client, but CODEMIND's protected application workflows continue through the CODEMIND API. If a mobile feature explicitly uses that public client, add the two public values to `apps/mobile/.env`, preserving existing entries:

```dotenv
EXPO_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=<public-anon-or-publishable-key>
```

Restart Metro after changing the file:

```powershell
Set-Location C:\Users\proje\Downloads\CodeMind
npm run dev:mobile -- --clear
```

Do not configure a service-role key on mobile. The API-mediated Storage endpoints do not require Supabase variables in the Expo app.

The web app does not need Supabase credentials or a Supabase client for the supported integration.

## Optional private Storage

The API offers private, user-scoped file storage through the official Supabase JavaScript SDK. Before using it, create one bucket manually:

1. In Supabase, open **Storage > New bucket**.
2. Name it `codemind-private` (or use the exact value of server-side `SUPABASE_STORAGE_BUCKET`).
3. Keep **Public bucket** disabled.
4. Set the file size limit to **512 KiB**.
5. Restrict MIME types to `image/jpeg`, `image/png`, `image/webp`, and `application/pdf`.
6. Do not add permissive `anon` or `authenticated` Storage policies. This integration has no Supabase Auth identity; the API authenticates with CODEMIND sessions, checks ownership, uses server-generated object paths under `users/<CODEMIND-user-id>/...`, and returns signed download URLs that expire after 10 minutes.

Supported file types depend on the upload kind: profile and showcase uploads accept JPEG, PNG, and WebP; attachment uploads additionally accept PDF. Content signatures are checked, SVG/HTML are not accepted, and user uploads are limited to 512 KiB. Signed URL and delete operations reject paths outside the signed-in CODEMIND user's namespace. Since the API uses a service-role key, Supabase Storage RLS is bypassed for these server operations; do not expose those credentials or add direct client upload access. Keep the bucket private.

### API routes

All routes require an authenticated CODEMIND session:

- `POST /api/supabase/storage/upload` — JSON body: `{ "kind": "profile|showcase|attachment", "contentType": "...", "dataBase64": "..." }`. Returns an owner-scoped object path and a 10-minute signed URL.
- `POST /api/supabase/storage/signed-url` — JSON body: `{ "objectPath": "users/<your-user-id>/..." }`. Returns a new signed URL only for the current user's file.
- `DELETE /api/supabase/storage` — JSON body: `{ "objectPath": "users/<your-user-id>/..." }`. Deletes only the current user's file.

Uploads are rate-limited. The routes do not make files public and do not modify CODEMIND profile/community records automatically; callers must store the returned object path in the relevant CODEMIND feature if/when that feature is wired to these uploads.

## Connectivity and status

Default status performs a real, safe request to Supabase's public Auth settings endpoint using only the public anon key:

```powershell
Invoke-RestMethod http://localhost:4000/api/supabase/status
```

Expected status values:

- `not_configured` — optional API configuration is absent.
- `configured` — valid URL and public key are present, but connectivity was not probed. Request this diagnostic explicitly with `?probe=false`.
- `connected` — the live public settings request succeeded.
- `connection_failed` — values are incomplete/invalid, Supabase rejected them, or the request timed out/failed.

The Supabase state is informational; missing or unavailable Supabase does not make API health fail. The service-role key is never returned; status exposes only whether it is configured.

## Data, RLS, and security

- PostgreSQL/Prisma remains authoritative for CODEMIND users, sessions, projects, repositories, workspaces, and conversations. Do not replace the API's `DATABASE_URL` with a Supabase database URL as part of this integration.
- No migration, table, bucket, policy, Auth provider, or Realtime publication is created automatically.
- For any future Supabase database tables, enable RLS and write narrowly scoped policies for each operation. Do not grant unrestricted access to `anon` or `authenticated`, and do not treat the public anon key as authorization.
- Do not use Supabase Auth or synchronize duplicate users unless a separately designed, explicit feature requires it.
- Keep provider secrets and service-role keys server-side. Do not log their values.

## Local setup reminders

Edit `.env` files locally; never paste credentials into chat. The repository's `.env.example` files contain placeholders only. The local API's health check verifies connectivity, but a `configured` response does not prove Storage bucket access. To verify Storage itself, use an authenticated CODEMIND session to perform a small upload, request a fresh signed URL, and delete the uploaded test object.
