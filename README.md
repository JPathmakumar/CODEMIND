# CODEMIND

### Think smarter. Build faster. Create together.

**CODEMIND** is an AI-powered software development platform that brings coding, AI assistance, GitHub integration, and developer collaboration into one connected ecosystem.

It is designed to give developers a place to understand code, build projects, manage repositories, and connect with other developers without constantly switching between different tools.

---

# Table of Contents

1. [What is CODEMIND?](#what-is-codemind)
2. [Features](#features)
3. [How CODEMIND Works](#how-codemind-works)
4. [Technology Stack](#technology-stack)
5. [Project Structure](#project-structure)
6. [Laptop Requirements](#laptop-requirements)
7. [Installation Guide](#installation-guide)
8. [Environment Configuration](#environment-configuration)
9. [Database Setup](#database-setup)
10. [Running CODEMIND](#running-codemind)
11. [Mobile Application Setup](#mobile-application-setup)
12. [Supabase Setup](#supabase-setup)
13. [GitHub Integration](#github-integration)
14. [Testing and Verification](#testing-and-verification)
15. [Troubleshooting](#troubleshooting)
16. [Security](#security)
17. [Future Development](#future-development)

---

> **🚀 Coming Soon:** A public link to access CODEMIND directly through your browser will be available soon. Stay tuned for the official launch!

# What is CODEMIND?

CODEMIND is a multi-application software development platform built around an intelligent coding assistant called **NEXUS AI**.

It combines:

- AI-powered coding assistance.
- An integrated development environment.
- GitHub-related functionality.
- A developer community.
- Remote AI infrastructure.
- A mobile application.
- Authentication and session management.

The long-term vision is to create an intelligent development ecosystem where developers can plan, build, understand, and collaborate on software projects in one place.

# Features

## 1. NEXUS AI

NEXUS is CODEMIND's AI-powered coding assistant.

It is designed to help developers:

- Understand existing source code.
- Ask questions about their projects.
- Explore repository information.
- Receive programming assistance.
- Troubleshoot development problems.
- Improve their coding workflow.

CODEMIND uses a separate AI service so AI processing does not have to run directly on the user's mobile device.

The architecture supports external AI providers and local AI integrations.

## 2. Integrated Development Environment

CODEMIND includes a VS Code-inspired coding environment.

Features include:

- Monaco code editor.
- File explorer.
- Multiple editor tabs.
- Code editing and saving.
- Terminal integration.
- Development workspace management.
- Code formatting and diagnostics.

The goal is to provide developers with an integrated place to work on their projects.

## 3. GitHub Integration

CODEMIND is designed to connect development workflows with GitHub.

GitHub-related functionality includes authentication and repository integration.

The goal is to help developers access their repositories and incorporate their existing GitHub workflow into CODEMIND.

Live OAuth availability depends on valid GitHub credentials and callback configuration.

## 4. Developer Community

CODEMIND includes a dedicated developer community.

Community capabilities include:

- Developer profiles.
- Posts and comments.
- Likes and shares.
- Following and blocking developers.
- Project showcases.
- Discussions and replies.
- Collaboration invitations.
- Notifications.
- Search.
- Reporting and moderation.

The community is designed to help developers share their work, exchange knowledge, and collaborate.

## 5. Mobile Application

CODEMIND also includes a React Native and Expo mobile application.

The mobile experience is designed to extend CODEMIND beyond the desktop and support Android and iOS.

It communicates with the CODEMIND API rather than requiring the entire development environment to run on a phone.

## 6. Authentication and Security

CODEMIND includes backend authentication and application security features.

These include:

- User authentication.
- Session management.
- Access controls.
- Protected API endpoints.
- Authorization checks.
- Community privacy controls.
- Rate limiting.

## 7. Remote AI Infrastructure

CODEMIND includes a separate AI service under `apps/ai`.

This architecture separates AI processing from the main API and frontend.

It allows CODEMIND to connect to AI providers without requiring developers to run a large AI model directly on their laptops or phones.

---

# How CODEMIND Works

CODEMIND uses multiple applications that communicate through APIs.

```text
                 CODEMIND
                     |
        +------------+------------+
        |            |            |
       WEB         MOBILE       NEXUS AI
        |            |            |
        +------------+------------+
                     |
                 API SERVER
                     |
        +------------+------------+
        |            |            |
     PostgreSQL   AI SERVICE    GitHub
        |            |
      Prisma     AI PROVIDERS
                     |
                  OLLAMA
              (Optional local AI)
```

### Web Application

The web frontend provides the main desktop interface.

It communicates with the backend API to access application functionality.

### Mobile Application

The mobile app uses the same backend API to access supported CODEMIND features.

### API Server

The API server handles authentication, application logic, database operations, community functionality, and communication with other services.

### AI Service

The separate AI service handles AI-related requests and communicates with configured AI providers.

### Database

PostgreSQL stores the main application data, with Prisma providing database access and schema management.

### Supabase

Supabase is an optional integration for supported services such as storage. It does not replace CODEMIND's existing PostgreSQL database or authentication system.

---

# Technology Stack

| Component | Technology |
|---|---|
| Frontend | React 19 |
| Language | TypeScript |
| Web build tool | Vite |
| Backend | Node.js |
| API framework | Express 5 |
| Database | PostgreSQL |
| ORM | Prisma |
| Code editor | Monaco Editor |
| Mobile | React Native |
| Mobile framework | Expo |
| AI service | Node.js and TypeScript |
| Local AI option | Ollama |
| Version control | Git and GitHub |
| Optional integration | Supabase |

---

# Project Structure

```text
CODEMIND/
│
├── apps/
│   ├── web/                  # React web application
│   │
│   ├── api/                  # Express backend API
│   │   ├── src/
│   │   │   └── services/
│   │   │       ├── auth/
│   │   │       ├── users/
│   │   │       ├── email/
│   │   │       ├── admin/
│   │   │       ├── members/
│   │   │       ├── github/
│   │   │       ├── nexus/
│   │   │       ├── ai/
│   │   │       ├── community/
│   │   │       └── supabase/
│   │   │
│   │   └── prisma/
│   │
│   ├── mobile/               # React Native / Expo app
│   │
│   ├── ai/                   # Remote AI service
│   │
│   └── community/            # Community module and documentation
│
├── package.json
├── HACKATHON_SUBMISSION.md
├── DEMO_SCRIPT.md
└── README.md
```

Some service folders or files may vary as development continues.

---

# Laptop Requirements

CODEMIND is designed to run on a development laptop.

### Recommended requirements

| Component | Recommendation |
|---|---|
| Operating system | Windows 10/11, macOS, or Linux |
| Processor | Intel Core i5 or equivalent |
| RAM | 16 GB recommended |
| Storage | 10 GB or more available |
| Node.js | Version 20 or newer |
| npm | Compatible with installed Node.js |
| Database | PostgreSQL |
| Container runtime | Docker Desktop, if using the provided database container |
| Internet | Required for installation and remote integrations |

A smaller laptop can run CODEMIND, but running several development services and a local AI model simultaneously may require additional resources.

---

# Installation Guide

The following instructions use Windows PowerShell.

## Step 1: Install the required software

Install:

1. Node.js: https://nodejs.org/
2. Git: https://git-scm.com/
3. Docker Desktop: https://www.docker.com/products/docker-desktop/
4. Visual Studio Code: https://code.visualstudio.com/

If you use a different PostgreSQL installation, Docker is optional.

## Step 2: Download CODEMIND

Clone the repository:

```powershell
git clone https://github.com/JPathmakumar/CODEMIND.git
```

Open the project:

```powershell
cd CODEMIND
```

## Step 3: Install dependencies

From the project root:

```powershell
npm.cmd install
```

If the repository uses npm workspaces, this should install the configured workspace dependencies.

Follow any additional application-specific installation instructions if required.

## Step 4: Configure environment variables

Create local environment files using the example files provided in the repository.

Do not commit your real `.env` files.

The API, AI, web, and mobile applications may each require separate configuration.

---

# Environment Configuration

## API

Location:

`apps/api/.env`

Example:

```env
DATABASE_URL="postgresql://codemind:YOUR_PASSWORD@localhost:5432/codemind"

PORT=4000

SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
GITHUB_CALLBACK_URL=http://localhost:4000/api/auth/github/callback
GITHUB_OAUTH_STATE_SECRET=

GEMINI_API_KEY=
GEMINI_MODEL=

RESEND_API_KEY=
EMAIL_FROM=
```

Use the exact variable names and required values from the application's environment validation and example files.

## AI Service

Location:

`apps/ai/.env`

Configure the AI service URL, provider credentials, and shared API authentication secret according to the existing AI service configuration.

Keep the API and AI service shared secret identical on both sides.

Do not expose it to the frontend.

## Web Application

Location:

`apps/web/.env`

Only configure the variables required by the existing Vite application.

Variables exposed through `VITE_` are public and must never contain secrets.

## Mobile Application

Location:

`apps/mobile/.env`

Example:

```env
EXPO_PUBLIC_API_URL=http://YOUR_PC_LAN_IP:4000/api
EXPO_PUBLIC_APP_ORIGIN=codemind://app

EXPO_PUBLIC_SUPABASE_URL=
EXPO_PUBLIC_SUPABASE_ANON_KEY=
```

Replace `YOUR_PC_LAN_IP` with the laptop's local network IP address when testing on a physical phone.

For example:

```env
EXPO_PUBLIC_API_URL=http://192.168.1.100:4000/api
```

Do not use `localhost` for the API URL on a physical Android or iOS device. On the phone, localhost refers to the phone itself.

---

# Database Setup

CODEMIND uses PostgreSQL and Prisma.

The main application database stores information such as:

- Users.
- Authentication and sessions.
- Workspaces.
- Repositories.
- NEXUS conversations.
- Community data.
- Other application records.

## Option A: Docker PostgreSQL

If using the existing Docker configuration, start Docker Desktop first.

Check running containers:

```powershell
docker ps
```

If the existing container is already configured:

```powershell
docker start codemind-postgres
```

Verify PostgreSQL:

```powershell
docker exec codemind-postgres pg_isready -U codemind
```

## Option B: Run database migrations

Open a new PowerShell terminal:

```powershell
cd apps/api
```

Generate the Prisma client:

```powershell
npx.cmd prisma generate
```

Apply existing production migrations:

```powershell
npx.cmd prisma migrate deploy
```

Check migration status:

```powershell
npx.cmd prisma migrate status
```

**Important:** Never use `prisma migrate reset` on an existing database containing important data.

---

# Running CODEMIND

CODEMIND consists of multiple services.

Run each service in a separate PowerShell terminal.

## Terminal 1 — API Server

```powershell
cd apps/api
npm.cmd run dev
```

API:

`http://localhost:4000`

Health endpoint:

`http://localhost:4000/api/health`

## Terminal 2 — AI Service

From the project root, use the configured root startup script:

```powershell
npm.cmd run dev:ai
```

AI service:

`http://localhost:4100`

If the root script is unavailable in your checkout, use the AI application's own development script as defined in its `package.json`.

## Terminal 3 — Web Application

```powershell
cd apps/web
npm.cmd run dev
```

Web application:

`http://localhost:5173`

## Terminal 4 — Mobile Application

```powershell
cd apps/mobile
npx.cmd expo start --clear
```

Expo Metro:

`http://localhost:8081`

The QR code can be scanned with Expo Go when the application and installed dependencies are compatible.

---

# Mobile Application Setup

To test CODEMIND on a physical Android or iOS device:

1. Connect the phone and laptop to the same Wi-Fi network.
2. Find the laptop's local IP address.
3. Set `EXPO_PUBLIC_API_URL` to the laptop's LAN address.
4. Make sure the API server is running.
5. Allow the API port through Windows Firewall on your private network.
6. Start Expo.
7. Open the app on your phone.

To find your Windows Wi-Fi IP:

```powershell
Get-NetIPAddress -InterfaceAlias Wi-Fi -AddressFamily IPv4
```

Use the correct active network address.

---

# Supabase Setup

Supabase is an optional integration.

The existing CODEMIND PostgreSQL database and authentication remain authoritative.

## Step 1: Create a Supabase project

Visit:

https://supabase.com/

Create an account and a new project.

## Step 2: Obtain your project credentials

Open your Supabase dashboard.

Go to:

**Project Settings → API**

Copy:

- Project URL.
- Public anon/publishable key.

## Step 3: Configure the API

Add the credentials to:

`apps/api/.env`

```env
SUPABASE_URL=https://YOUR_PROJECT.supabase.co
SUPABASE_ANON_KEY=YOUR_PUBLIC_KEY
```

Only configure the service role key if a server-side feature explicitly requires it.

## Step 4: Configure mobile

Add the public values to:

`apps/mobile/.env`

```env
EXPO_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=YOUR_PUBLIC_KEY
```

## Step 5: Configure Storage if implemented

If CODEMIND's storage integration is enabled, create the required buckets in Supabase Storage.

Use private buckets for private user files and configure appropriate access policies.

Do not enable unrestricted public access to private content.

## Step 6: Verify the connection

Restart the API and check:

`http://localhost:4000/api/supabase/status`

A configured project should report a successful connection only after a real connectivity check.

If Supabase is not configured, the existing CODEMIND application should continue to operate using its primary PostgreSQL database.

---

# GitHub Integration

CODEMIND supports GitHub-related functionality.

To configure live GitHub OAuth:

1. Open GitHub Developer Settings.
2. Create an OAuth application.
3. Set the callback URL to the callback configured by CODEMIND.
4. Copy the client ID and client secret.
5. Configure the corresponding API environment variables.
6. Restart the API.
7. Test the OAuth flow.

The local callback used in the current development configuration is:

`http://localhost:4000/api/auth/github/callback`

For production, configure the correct public callback URL.

Never expose the GitHub client secret to the browser or mobile application.

---

# Testing and Verification

After setup, verify the applications.

### API

```powershell
Invoke-RestMethod http://localhost:4000/api/health
```

### Web

Open:

`http://localhost:5173`

### AI

Check the configured AI health endpoint and send a test request through NEXUS.

### Database

```powershell
cd apps/api
npx.cmd prisma migrate status
```

### Web production build

```powershell
cd apps/web
npm.cmd run build
```

### API build

```powershell
cd apps/api
npm.cmd run build
```

### Mobile validation

```powershell
cd apps/mobile
npx.cmd tsc --noEmit
```

Run the existing lint and test scripts defined in each application's `package.json`.

---

# Troubleshooting

## API is not connecting

- Confirm PostgreSQL is running.
- Verify `DATABASE_URL`.
- Check that port 4000 is available.
- Review the API terminal for errors.

## Mobile cannot connect to API

- Make sure the phone and laptop share the same Wi-Fi.
- Use the laptop's LAN IP, not `localhost`.
- Check Windows Firewall.
- Restart Expo after changing environment variables.

## NEXUS AI is not responding

- Confirm the API is running.
- Confirm the AI service is running.
- Check the API-to-AI URL and shared secret.
- Verify the configured AI provider is available.
- Check the AI service logs.

## GitHub login is not working

- Verify the OAuth client ID and secret.
- Check the callback URL.
- Verify the OAuth state configuration.
- Check the API logs.

## Supabase reports not configured

- Verify the project URL and public key.
- Check environment variable names.
- Restart the API.
- Verify the status endpoint again.

---

# Security

CODEMIND is designed with security in mind.

Important security practices:

- Never commit `.env` files.
- Never expose private API credentials.
- Keep service role keys server-side only.
- Protect private repositories and user content.
- Validate uploaded files.
- Enforce authorization on protected endpoints.
- Use secure session handling.
- Apply appropriate database access policies.
- Back up important database data before migrations.

---

# Future Development

My vision for CODEMIND is to continue expanding it into a complete intelligent development ecosystem.

Planned improvements include:

- More capable NEXUS AI models.
- Multi-agent coding workflows.
- Advanced repository understanding.
- Automated debugging and testing.
- Improved GitHub workflows.
- More powerful IDE capabilities.
- Expanded developer collaboration.
- Enhanced Android and iOS experiences.
- Additional security and monitoring tools.

---

# Contributing

Contributions, ideas, and feedback are welcome.

If you want to improve CODEMIND:

1. Fork the repository.
2. Create a feature branch.
3. Make your changes.
4. Test your implementation.
5. Submit a pull request.

Please avoid committing credentials, private configuration, or personal data.

---

# Project Information

**Project:** CODEMIND

**AI Assistant:** NEXUS AI

**Developer:** Jonathan Pathmakumar

**Repository:** https://github.com/JPathmakumar/CODEMIND

**License:** See the repository's LICENSE file.

---

## CODEMIND

**Think smarter. Build faster. Create together.**
