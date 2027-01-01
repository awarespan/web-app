# AWARESPAN operator console

This private React application connects to the same Spring Boot gateway as the Android app. Set `VITE_AWARESPAN_API_BASE_URL` to the gateway HTTPS origin. The default follows the existing Android production configuration. Set the console origin in the gateway's `CORS_ALLOWED_ORIGINS` and configure deployment access controls on the host. The prepared Cloudflare Pages hostname is `dashboard.awarespan.bchbenjamin.in`; see `docs/CLOUDFLARE_PAGES.md`.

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

The incident archive keeps its server-side page navigation and verification-state filters. A separate authenticated cursor stream bootstraps the latest 100 incidents, then consumes ordered new and updated incident deltas using the backend `(updatedAt, incidentId)` cursor. It runs on initial sign-in, WebSocket-triggered refreshes, manual refresh and the 30-second refresh cycle. Each refresh consumes at most 20 pages of 100; any remaining backlog continues on the next refresh. Cursor status and last-sync time are shown in Diagnostics. The browser holds this cursor in memory and establishes a new recent-history high-water mark after a page reload.

Pull requests run the production TypeScript/Vite build and the Playwright browser suite through GitHub Actions.

The repository is configured for Cloudflare Pages (Vite output `dist`) and uses `public/_redirects` for client-side route refreshes. No deployment has been run from this checkout.
