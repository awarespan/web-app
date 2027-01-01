# Cloudflare Pages deployment preparation

This repository is a Vite React single-page application. It is prepared for Cloudflare Pages Git integration; no Cloudflare account, project, custom domain, or deployment has been created from this checkout.

## Pages project settings

- Repository: `awarespan/web-app`
- Production branch: `main`
- Root directory: `/`
- Build command: `npm ci && npm run build`
- Build output directory: `dist`
- Node.js: set `NODE_VERSION=22.20.0` in the Pages build environment.
- Environment: configure `VITE_AWARESPAN_API_BASE_URL=https://api.awarespan.bchbenjamin.in/` for Production and Preview only when the gateway environment is intended to serve that preview.
- Wrangler Pages project name: `awarespan-dashboard` (declared in `wrangler.toml`).
- Custom production hostname: `dashboard.awarespan.bchbenjamin.in` (bind it in the AWARESPAN Cloudflare account after the demo).

The repository includes `public/_redirects` so direct navigation and reloads on client-side routes return the SPA entrypoint. `public/_headers` supplies baseline browser security headers, disables caching of the HTML shell, and gives hashed Vite assets long-lived immutable caching. Vite copies both files into `dist/` during build.

## Access and API requirements

This is a private operator console. Apply an authenticated Cloudflare Access policy to the Pages hostname before making it reachable to operators. Do not put API keys, node secrets, bootstrap credentials, refresh tokens, or other secrets in `VITE_*` variables: Vite embeds those values in browser assets. The console currently keeps access/refresh tokens in memory; it is not an identity provider.

The Spring Boot gateway must allow the deployed dashboard origin in `CORS_ALLOWED_ORIGINS`. The dashboard's browser API origin remains `https://api.awarespan.bchbenjamin.in/`; keep it in `VITE_AWARESPAN_API_BASE_URL` and never put credentials in build-time variables. The API origin above is public configuration, not a credential. Keep the backend on its current Render deployment for the demo; do not change its service or database from this repository.

## Local release gate

```sh
npm ci
npm run build
npx playwright install chromium
npm test
```

After the database cursor API is merged and deployed, remove the draft label from the dashboard's cursor-sync PR only after the browser suite and authenticated end-to-end sync checks pass. The current cursor-sync feature is intentionally still draft until that backend contract is available.
