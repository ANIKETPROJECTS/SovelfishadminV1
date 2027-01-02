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
| `META_WHATSAPP_ACCESS_TOKEN` | Server-only token for retrieving inbound Live Chat media from Meta |
| `META_WHATSAPP_PHONE_NUMBER_ID` | WhatsApp number ID shared by AtWassup Live Chat and order/payment notifications |
| `AIRAVATA_API_BASE_URL` | AtWassup service base URL used by the server |
| `AIRAVATA_API_KEY` | Server-only AtWassup API key; never expose it to the browser |
| `RAZORPAY_KEY_ID` | Server-side Razorpay API key ID |
| `RAZORPAY_KEY_SECRET` | Server-only Razorpay API key secret |
| `RAZORPAY_WEBHOOK_SECRET` | Server-only signing secret for Razorpay webhook verification |

The automated WhatsApp chatbot, inbound webhook, and WhatsApp Flow have been removed. Staff Live Chat and independent order/payment notification templates remain. Both staff replies and order/payment templates send through AtWassup so outbound messages appear in its conversation history used by Live Chat. Meta's access token remains server-side for inbound media retrieval only.

The public guest Quick Order API is mounted at `/api/public/quick-order`. Its catalog is `GET /catalog`, checkout creation is `POST /checkouts`, and browser payment verification is `POST /verify-payment`. The API resolves the single active configured store internally; do not require a sub-hub ID from the customer-facing page. It uses the existing website product, stock, and area-fee rules, and creates the Admin order only after Razorpay confirms capture. Keep the existing instant-delivery rule: the API calculates today's delivery date or the next day after the 5 PM IST cutoff; it does not offer time slots. Configure `/api/razorpay/webhook` for Razorpay's `payment.captured` event, using the configured `RAZORPAY_WEBHOOK_SECRET`, so a closed browser can still complete the order.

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
