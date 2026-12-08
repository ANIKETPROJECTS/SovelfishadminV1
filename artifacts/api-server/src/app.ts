import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import path from "node:path";
import fs from "node:fs";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    autoLogging: false,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use((req: any, res: any, next: any) => {
  const startedAt = Date.now();
  res.once("finish", () => {
    const pathname = String(req.url ?? "").split("?")[0];
    const routinePoll =
      (req.method === "GET" && [
        "/api/orders",
        "/api/orders/stats",
        "/api/worker/porter-jobs/next",
        "/api/worker/porter-setup/worker-state",
        "/api/worker/porter-setup/commands/next",
      ].includes(pathname)) ||
      (req.method === "POST" && [
        "/api/worker/porter-setup/heartbeat",
        "/api/worker/porter-launcher/heartbeat",
      ].includes(pathname));
    const fields = {
      requestId: req.id,
      method: req.method,
      path: pathname,
      statusCode: res.statusCode,
      responseTimeMs: Date.now() - startedAt,
    };

    if (res.statusCode >= 500) {
      req.log.error(fields, "request failed");
    } else if (res.statusCode >= 400) {
      req.log.warn(fields, "request rejected");
    } else if (!routinePoll) {
      req.log.info(fields, "request completed");
    }
  });
  next();
});
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.text());

app.use("/api", router);

// Serve locally uploaded images from <project-root>/Images/
// Works in both dev (Replit) and production (VPS) since cwd is the project root in both.
const imagesDir = path.join(process.cwd(), "Images");
fs.mkdirSync(imagesDir, { recursive: true });
fs.mkdirSync(path.join(imagesDir, "freshstock", "productimages"), { recursive: true });
app.use("/images", express.static(imagesDir));

// In production, serve the React frontend from the built dist folder.
// The path is resolved relative to the process working directory (cwd in ecosystem.config.cjs).
if (process.env["NODE_ENV"] === "production") {
  const frontendDist = path.resolve(process.cwd(), "artifacts/fishtokri-admin/dist/public");
  if (fs.existsSync(frontendDist)) {
    app.use(express.static(frontendDist));
    // All non-API routes fall through to React's index.html for client-side routing.
    // Express 5 requires explicit wildcard syntax — "/*" is invalid, use a catch-all middleware instead.
    app.use((_req, res) => {
      res.sendFile(path.join(frontendDist, "index.html"));
    });
    logger.info({ frontendDist }, "Serving frontend static files");
  } else {
    logger.warn({ frontendDist }, "Frontend dist folder not found — run: npm --prefix artifacts/fishtokri-admin run build");
  }
}

export default app;
