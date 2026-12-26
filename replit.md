# Fresh Stock Xchange Admin

Operations console for the Fresh Stock Xchange distribution network.

## Stack
- **Frontend:** React 19, Vite 7, TailwindCSS 4, TanStack Query v5, Wouter routing, shadcn/ui (Radix UI)
- **Backend:** Express 5, MongoDB (Mongoose), Zod validation, Pino logging
- **Monorepo:** pnpm workspaces (`pnpm-workspace.yaml`)
- **Shared packages:** `lib/api-client-react`, `lib/api-zod`, `lib/db`

## How to run on Replit

Click **Run** to start the **Project** workflow, which runs both services:

| Workflow | Command | Port |
|---|---|---|
| **Start API** | `pnpm install && cd artifacts/api-server && pnpm run build && cd ../.. && PORT=8080 node --enable-source-maps scripts/run-api.mjs` | 8080 |
| **artifacts/fishtokri-admin: web** | `PORT=5000 BASE_PATH=/ pnpm --filter @workspace/fishtokri-admin run dev --strictPort` | 5000 |

The frontend proxies `/api` requests to the API at port 8080 (configured in `vite.config.ts`).

## Secrets
`MONGODB_URI` and `SESSION_SECRET` are configured for this import. Feature-specific credentials below are not required to display the login screen. Keep all credentials in Secrets, never in tracked process configuration.

| Secret | Purpose |
|---|---|
| `MONGODB_URI` | MongoDB Atlas connection string |
| `SESSION_SECRET` | Express session signing |
| `WORKER_TOKEN` | Authenticates the local Windows Porter phone worker |
| `CLOUDINARY_CLOUD_NAME` | Optional: Cloudinary image uploads |
| `CLOUDINARY_API_KEY` | Optional: Cloudinary image uploads |
| `CLOUDINARY_API_SECRET` | Optional: Cloudinary image uploads |
| `QZ_CERTIFICATE` | Optional: QZ Tray print certificate |
| `QZ_PRIVATE_KEY` | Optional: QZ Tray print signing key |
| `META_WHATSAPP_ACCESS_TOKEN` | Server-only token for Meta WhatsApp payment templates |
| `META_WHATSAPP_PHONE_NUMBER_ID` | Meta WhatsApp Cloud API sender ID |
| `META_WHATSAPP_FLOW_PRIVATE_KEY` | Server-only RSA private key for encrypted WhatsApp Flow data exchange |
| `AIRAVATA_API_BASE_URL` | AtWassup service base URL used by the server |
| `AIRAVATA_API_KEY` | Server-only AtWassup API key; never expose it to the browser |
| `WHATSAPP_APP_SECRET` | Verifies Meta webhook signatures |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | Verifies Meta webhook setup handshakes |
| `PHONEPE_CLIENT_ID` | PhonePe Payment Gateway V2 client ID |
| `PHONEPE_CLIENT_SECRET` | Server-only PhonePe Payment Gateway V2 client secret |
| `PHONEPE_WEBHOOK_USERNAME` | PhonePe SHA webhook username configured in the PhonePe dashboard |
| `PHONEPE_WEBHOOK_PASSWORD` | Server-only PhonePe SHA webhook password configured in the PhonePe dashboard |

`META_WHATSAPP_ORDER_FLOW_ID`, `META_WHATSAPP_PHONE_NUMBER_ID`, `PHONEPE_CLIENT_VERSION`, `PHONEPE_ENV`, `PHONEPE_REDIRECT_BASE_URL`, `WHATSAPP_BOT_MODE`, and `FRESHSTOCK_SUPPORT_PHONE_NUMBER` are non-secret configuration values. The PhonePe environment defaults to `sandbox`; bot mode defaults to `test` and prevents live PhonePe payments until explicitly changed. Do not switch to `live` until the flow is verified and approved. `PHONEPE_REDIRECT_BASE_URL` must be the public HTTPS URL ending in `/api/whatsapp-bot/payment-return`. PhonePe webhook username/password are separate from the PhonePe PG client credentials and the Meta webhook secrets.

The scripted WhatsApp order flow uses no AI and has no sender allowlist: any person messaging the connected WhatsApp number can use it. When `META_WHATSAPP_ORDER_FLOW_ID` and `META_WHATSAPP_FLOW_PRIVATE_KEY` are configured, buyers use a native WhatsApp Flow to select products, cutting, quantities, delivery area, and address; otherwise the existing chat picker remains the fallback. Upload `artifacts/api-server/flows/whatsapp-order-form.json` as a Flow in Meta, set its HTTPS data endpoint to `/api/whatsapp-bot/flow-endpoint`, and configure the matching public key with Meta. Meta webhook URL: `/api/whatsapp-bot/webhook`; PhonePe webhook URL: `/api/whatsapp-bot/phonepe-webhook`. Confirmed test orders are real Admin-visible orders in the shared `orders` database and regular orders reserve stock, so test with a dedicated test product.

## Project structure
```
artifacts/
  api-server/       # Express API (build → dist/index.mjs)
  fishtokri-admin/  # React + Vite admin dashboard
  mockup-sandbox/   # Component prototyping (design only)
lib/
  api-client-react/ # Shared React Query hooks
  api-zod/          # Shared Zod schemas
  db/               # DB utilities
scripts/
  dev.sh            # Waits for API health before starting frontend
```

## Notes
- The API has **no watch mode** — after editing `api-server/src/`, restart the `Start API` workflow to rebuild and reload.
- Login requires user accounts seeded in MongoDB (`hub_users` collection).

## Startup verified on Replit (2026-12-12)

Both workflows must be running simultaneously:

1. **Start API** — installs deps, builds `artifacts/api-server` with esbuild, starts Express on port 8080.
   Expected log lines confirming healthy boot:
   ```
   INFO: Connected to MongoDB (fishtokri_admin)
   INFO: Server listening  port: 8080
   INFO: Connected to sub hub DB  dbName: "orders"
   ```

2. **artifacts/fishtokri-admin: web** — starts Vite dev server on port 5000 using the artifact-managed workflow. Run `pnpm install` once after importing.
   Expected output: `VITE v8.x  ready in ...ms`

Verified: API health through the frontend proxy (`/api/healthz` returns `{"status":"ok"}`) and the rendered account-selection screen without browser errors. MongoDB-backed sign-in and authenticated dashboard screens have not been verified.

The imported lockfile contained firewall-blocked versions of Express's proxy dependency and Orval. Express was updated within version 5 and Orval within version 8; a full frozen-lockfile install now succeeds.

The sign-in screen is served at `/` and offers only **Master Admin**. Users must exist in the `hub_users` MongoDB collection.

Existing credentials previously embedded in the imported PM2 configuration were replaced with environment references. Rotate previously committed credentials; removing them from the current file does not remove them from Git history.
