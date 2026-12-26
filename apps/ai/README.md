# CODEMIND Remote NEXUS AI Service

This is the provider gateway for remote NEXUS inference. The CODEMIND API remains the public authenticated entry point; clients never call Ollama or Gemini directly.

## Local development

```powershell
Copy-Item apps/ai/.env.example apps/ai/.env
cd apps/ai
npm install
npm run dev
```

The service defaults to port `4100`.

## API server configuration

```text
AI_SERVICE_URL=http://localhost:4100
AI_SERVICE_SECRET=<same random secret as the AI service>
AI_SERVICE_TIMEOUT_MS=600000
AI_SERVICE_FALLBACK_TO_DIRECT=true
```

`AI_SERVICE_SECRET` is server-only. Never add it to `EXPO_PUBLIC_*` variables.

For Ollama on another computer or server, set `OLLAMA_BASE_URL` to a private/reachable endpoint. Do not expose Ollama to the public internet. Restrict firewall access to the AI service host and use the internal shared secret and HTTPS for deployed environments.
