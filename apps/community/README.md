# CODEMIND Community

CODEMIND Community is implemented inside the existing CODEMIND API and existing web/mobile applications. It does not create a separate authentication system or database authority.

## Architecture

- Authentication and sessions: existing CODEMIND Express API.
- Database: existing Prisma/PostgreSQL `User`, `Repository`, `IDEWorkspace`, and Community tables.
- Backend: `apps/api/src/services/community/` and `apps/api/src/routes/community.ts`.
- Web: existing `apps/web` `/community` route.
- Mobile: existing Expo `community` tab.
- Optional Supabase: not used by Community.

## Backend capabilities

- Developer profiles and privacy controls.
- Public and followed developer feeds.
- Posts, comments, replies, likes and duplicate-safe shares.
- Project showcases linked to owned repositories/workspaces.
- Developer follows and blocks.
- Discussions and collaboration invitations.
- Notifications, search, reports and moderator review.
- Server-side ownership, private-repository, self-action, and moderator authorization checks.

## API base

Authenticated endpoints use `/api/community/*`. Public developer-profile lookup is `GET /api/community/profiles/:username`.

## Local commands

```powershell
cd C:\Users\proje\Downloads\CodeMind
npm run dev:api
npm run dev:web
npm run dev:mobile -- --lan
```

PostgreSQL must be running and migrations must have been applied. Community data is stored in the same Prisma/PostgreSQL database as authentication and projects.
