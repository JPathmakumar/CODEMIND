# CODEMIND

## One-line tagline
CODEMIND is an AI-powered developer platform for understanding code, building projects, collaborating with developers, and shipping work from web or mobile.

## Problem statement
Developers lose context across repositories, editor workflows, AI chat tools, GitHub, and social/technical collaboration. Existing tools are often disconnected, and mobile experiences frequently reduce developer workflows to a thin interface.

## Solution
CODEMIND combines authenticated repository intelligence, NEXUS AI, an in-browser IDE, GitHub integration, official team administration, and a developer community into one existing application with one Prisma/PostgreSQL data layer.

## Target users
- Software developers and engineers
- Student and hackathon teams
- Open-source contributors
- Technical communities
- Teams reviewing or building repositories

## Main features
- Unified CODEMIND authentication and sessions
- Public signup and permanent Super Admin/team protections
- NEXUS repository-aware conversations
- Remote Ollama or Gemini AI providers
- GitHub OAuth, repository import, synchronization, branches and commits
- Monaco IDE, workspace files, terminal, preview and sandbox execution
- Developer profiles and privacy controls
- Posts, comments, replies, likes, shares and follows
- Project showcases, discussions and collaboration invitations
- Notifications, search, blocks, reports and moderator review
- React web and Expo Android/iOS applications

## Technical architecture
- Web: React 19, TypeScript, Vite
- API: Express 5, TypeScript
- Database: PostgreSQL through Prisma
- Mobile: existing Expo React Native application
- AI gateway: optional independent `apps/ai` service
- GitHub: server-side Octokit and OAuth
- Optional integration: Supabase public readiness only

```text
Web / Android / iOS
        |
        v
CODEMIND Express API
        |
        +--> PostgreSQL / Prisma
        +--> NEXUS repository context
        +--> Remote AI service
        +--> GitHub OAuth and APIs
        +--> Community and moderation services
```

## AI implementation
Clients communicate only with the authenticated CODEMIND API. The API either proxies NEXUS requests to `apps/ai` or falls back to direct server-side providers according to configuration. Ollama and Gemini are not exposed directly to web or Expo clients.

`apps/ai` validates requests, selects providers, enforces timeouts, supports provider fallback, tracks basic usage, and accepts only an internal shared secret from the API.

## GitHub integration
GitHub credentials and OAuth secrets remain on the API server. The API stores access tokens using authenticated encryption and validates signed OAuth state. Expo uses the existing `codemind` scheme and API-controlled callback flow. Repository operations remain user-owned and authenticated.

Physical-device OAuth is not claimed without a real Android/iOS callback test.

## Developer Community
The Community is integrated into the existing account system and PostgreSQL database. It includes profile privacy controls, feed ownership checks, private-repository showcase protection, follow/block behavior, collaboration invitations, notifications, search, reports and admin/moderator resolution.

## Web and mobile
The existing web and Expo applications remain separate presentational clients of the same API. No duplicate mobile application or duplicate authentication system was created.

## Security and privacy
- Authenticated session middleware
- Password hashing
- Hashes for email/team tokens
- Signed expiring OAuth state
- Server-encrypted GitHub tokens
- Owner/team protection
- Repository ownership enforcement
- Input and pagination limits
- Community authorization and moderator checks
- Private repository protection
- API-only provider secrets

## Installation

### Windows prerequisites
- Node.js and npm
- Docker Desktop or an existing PostgreSQL instance
- An existing CODEMIND database

### Install

```powershell
cd C:\Users\proje\Downloads\CodeMind
npm install
```

Copy environment templates and configure only required values:

```powershell
Copy-Item apps/api/.env.example apps/api/.env
Copy-Item apps/ai/.env.example apps/ai/.env
Copy-Item apps/mobile/.env.example apps/mobile/.env
```

### Start local services

```powershell
cd C:\Users\proje\Downloads\CodeMind
docker start codemind-postgres
npm run dev:api
npm run dev:ai
npm run dev:web
npm run dev:mobile -- --lan
```

In separate PowerShell terminals, run each command.

Ports:
- API: `4000`
- AI: `4100`
- Web: `5173`
- Expo: Metro’s assigned port

## Environment variables
Server API names include:
- `DATABASE_URL`
- `WEB_ORIGIN`
- `MOBILE_ORIGIN`
- `RESEND_API_KEY`
- `EMAIL_FROM`
- `GITHUB_CLIENT_ID`
- `GITHUB_CLIENT_SECRET`
- `GITHUB_CALLBACK_URL`
- `GITHUB_OAUTH_STATE_SECRET`
- `AI_SERVICE_URL`
- `AI_SERVICE_SECRET`
- `OLLAMA_BASE_URL`
- `OLLAMA_MODEL`
- `GEMINI_API_KEY`
- `GEMINI_MODEL`

Expo public names include only:
- `EXPO_PUBLIC_API_URL`
- `EXPO_PUBLIC_APP_ORIGIN`
- optional public Supabase values

No provider, database, GitHub client-secret or service-role credential belongs in an `EXPO_PUBLIC_*` variable.

## Known limitations
- Ollama or Gemini credentials are required for live AI responses.
- Remote AI and GitHub provider availability is network-dependent.
- Physical Android/iOS OAuth callback verification requires a development build and device.
- Supabase is optional and is not the CODEMIND account authority.
- Database-backed integration tests require a dedicated migrated test database.

## Demo walkthrough
1. Open the landing page and register or sign in.
2. Open Dashboard and explain the unified account/session model.
3. Open NEXUS and create a repository-aware conversation.
4. Open the IDE and demonstrate workspace/file editing.
5. Connect or refresh GitHub and show repository metadata.
6. Open Community and publish a post or discussion.
7. Show profile, notifications or moderation behavior.
8. Open Expo and demonstrate synchronized mobile navigation and API errors/states.

## Future improvements
- Streaming NEXUS responses across clients
- Production AI usage quotas and provider telemetry
- Stronger Community media storage
- Full discussion and collaboration moderation UI
- Automated physical-device OAuth and mobile UI test matrix
