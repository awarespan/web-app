# AWARESPAN operator console

This private React application connects to the same Spring Boot gateway as the Android app. Set `VITE_AWARESPAN_API_BASE_URL` to the gateway HTTPS origin. The default follows the existing Android production configuration. Set the console origin in the gateway's `CORS_ALLOWED_ORIGINS` and configure deployment access controls on the host. No deployment domain has been set in this checkout.

```sh
npm ci
npm run dev
npm run build
npx playwright install chromium
npm test
```

Commit the backend CI's `awarespan-openapi-contract` artifact as `contract/backend.openapi.json` and run `npm run generate:api` when the contract changes. The typed requests use that generated schema. The WebSocket session uses the gateway's `awarespan.events.v1` protocol.

Access and rotating refresh tokens stay in memory. The console clears data on sign-out and clears the corresponding resource cache on authorization and missing-resource responses. Browser tests use isolated fixtures. Production acceptance requires operator credentials and an authorized test environment for incident writes.

The console supports evidence images and records verification, escalation and resolution. Video, audio and thumbnail endpoints are unavailable. Gateway confidence settings and policy status are visible to both operator clients. Device policy application requires node acknowledgement, which the existing runtime does not expose.
