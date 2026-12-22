import express, { type Express } from "express";
import fs from "node:fs";
import path from "node:path";
import cors from "cors";
import pinoHttp from "pino-http";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import router from "./routes";
import { logger } from "./lib/logger";
import { config } from "./lib/config";
import { requestId, securityHeaders, corsOrigin, csrfProtection, writeRateLimit } from "./lib/security";
import { notFoundHandler, errorHandler } from "./lib/errors";
import { uploadsDir } from "./lib/uploads";
import { pool } from "@workspace/db";
import "./lib/types";

const app: Express = express();
app.disable("x-powered-by");
if (config.trustProxy) app.set("trust proxy", 1);

app.use(requestId);
app.use(securityHeaders);
app.use(pinoHttp({
  logger,
  genReqId: (req) => (req as express.Request).requestId,
  serializers: {
    req(req) { return { id: req.id, method: req.method, url: req.url?.split("?")[0] }; },
    res(res) { return { statusCode: res.statusCode }; },
  },
  autoLogging: { ignore: (req) => req.url === "/api/healthz" || req.url === "/api/readyz" },
}));

// Credentialed CORS only for exact allowlisted origins (CORS_ORIGINS).
// Same-origin deployments need no entries here.
app.use(cors({ origin: corsOrigin, credentials: true, methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] }));
app.use(express.json({ limit: "256kb" }));
app.use(express.urlencoded({ extended: false, limit: "64kb" }));

const PgSession = connectPgSimple(session);
// Share the application pool (DB_POOL_MAX can be 1 on Vercel) instead of
// opening a second default-sized pool for sessions in every function instance.
const sessionStore = process.env.DATABASE_URL
  ? new PgSession({ pool, tableName: "session", createTableIfMissing: false, pruneSessionInterval: 60 * 15 })
  : undefined;

app.use(session({
  store: sessionStore,
  name: "connect.sid",
  secret: config.sessionSecret,
  resave: false,
  saveUninitialized: false,
  rolling: false,
  cookie: {
    secure: config.cookieSecure,
    httpOnly: true,
    maxAge: config.sessionMaxAgeMs,
    // Lax by default: same-origin app works, cross-site POSTs don't carry
    // the cookie. "none" (cross-site frontend) requires COOKIE_SECURE=true
    // and a CORS_ORIGINS entry; see csrfProtection in lib/security.ts.
    sameSite: config.cookieSameSite,
    path: "/",
  },
}));

app.use(csrfProtection);

// Public images only (admin QR/banners). Private payment/dispute proofs are
// stored elsewhere and served via authenticated endpoints — never static.
const uploadStaticOptions = {
  index: false,
  dotfiles: "deny" as const,
  maxAge: "7d",
  setHeaders(res: express.Response) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  },
};
app.use("/api/uploads", express.static(uploadsDir, uploadStaticOptions));
// Read-only bundled public images remain available when writable uploads live
// in /tmp on Vercel. Private proofs are never mounted here.
const bundledUploadsDir = path.resolve(process.cwd(), "artifacts/api-server/public/uploads");
if (bundledUploadsDir !== uploadsDir && fs.existsSync(bundledUploadsDir)) {
  app.use("/api/uploads", express.static(bundledUploadsDir, uploadStaticOptions));
}

app.use("/api", (req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  return writeRateLimit(req, res, next);
});
app.use("/api", router);
app.use("/api", notFoundHandler);

// Single-origin staging/production: serve the built SPA from the API process
// when WEB_DIST_DIR (or the default workspace build output) exists. API paths
// are handled above and never fall through to index.html.
const webDistCandidates = [
  config.webDistDir ? path.resolve(config.webDistDir) : null,
  path.resolve(process.cwd(), "artifacts/freefire-tournament/dist/public"),
  path.resolve(process.cwd(), "../freefire-tournament/dist/public"),
].filter((v): v is string => Boolean(v));
const webDistDir = webDistCandidates.find((dir) => fs.existsSync(path.join(dir, "index.html")));
if (webDistDir) {
  app.use(express.static(webDistDir, {
    index: false,
    dotfiles: "deny",
    fallthrough: true,
    setHeaders(res, filePath) {
      if (filePath.includes(`${path.sep}assets${path.sep}`)) {
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      } else if (filePath.endsWith("index.html")) {
        res.setHeader("Cache-Control", "no-cache");
      } else {
        res.setHeader("Cache-Control", "public, max-age=3600");
      }
    },
  }));
  app.use((req, res, next) => {
    if (!["GET", "HEAD"].includes(req.method) || req.path.startsWith("/api/") || path.extname(req.path)) return next();
    res.setHeader("Cache-Control", "no-cache");
    return res.sendFile(path.join(webDistDir, "index.html"));
  });
}
app.use(errorHandler);

export default app;
