import express from "express";
import path from "path";
import dotenv from "dotenv";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import fs from "fs";
import { TAB_PATHS, PROTECTED_TABS } from "./src/lib/routes";
import { shortLinkTarget } from "./src/lib/shortLinks";
import { renderOgImage } from "./ogImage";

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Behind Railway/any reverse proxy, the real client address is in
// X-Forwarded-For - without this, req.ip is the proxy's own address and
// every visitor would share one rate-limit bucket.
app.set("trust proxy", 1);

app.disable("x-powered-by");

// Basic security headers on every response.
app.use((req, res, next) => {
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  // The safe part of a Content-Security-Policy: no plugins, no <base> tricks, no framing by other sites, plain-http
  // sub-resources upgraded. Script/style sources are deliberately not restricted (map, analytics, inline page scripts).
  if (process.env.NODE_ENV === "production") {
    res.setHeader("Content-Security-Policy", "object-src 'none'; base-uri 'self'; frame-ancestors 'self'; upgrade-insecure-requests");
  }
  next();
});

app.use(express.json({ limit: "50kb" }));

// Fallback tokens from PDF to ensure robust out-of-the-box execution
if (process.env.MAPBOX_ACCESS_TOKEN && !process.env.MAPBOX_ACCESS_TOKEN.startsWith("pk.")) {
  console.error("[config] MAPBOX_ACCESS_TOKEN is not a public pk. token: it is NOT sent to the browser. Fix the variable.");
}

const CONFIG = {
  SUPABASE_PROJECT_ID: process.env.SUPABASE_PROJECT_ID || "",
  SUPABASE_URL: process.env.SUPABASE_URL || "",
  SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY || "",
  // /api/config is public: only a Mapbox PUBLIC token (pk.) may ever be handed to the browser. Anything else
  // (a secret sk. token, or a key pasted into the wrong variable) is withheld and logged.
  MAPBOX_ACCESS_TOKEN: (process.env.MAPBOX_ACCESS_TOKEN || "").startsWith("pk.") ? process.env.MAPBOX_ACCESS_TOKEN! : "",
  MAPBOX_STYLE_URL: process.env.MAPBOX_STYLE_URL || ""
};

// API Route: Configuration sharing
app.get("/api/config", (req, res) => {
  res.json({
    supabaseProjectId: CONFIG.SUPABASE_PROJECT_ID,
    supabaseUrl: CONFIG.SUPABASE_URL,
    supabaseAnonKey: CONFIG.SUPABASE_ANON_KEY,
    mapboxAccessToken: CONFIG.MAPBOX_ACCESS_TOKEN,
    mapboxStyleUrl: CONFIG.MAPBOX_STYLE_URL
  });
});

/**
 * Minimal in-memory rate limiter for /api/gemini/advisor.
 *
 * This endpoint calls a paid, metered API and has no auth in front of it, so
 * it must not be reachable without limits once the server is public - see
 * 02_Product/Backend/Backend Overview.md ("Backend quality bar: rate limits,
 * validation, audit metadata"). A small local Map is deliberately preferred
 * over adding a dependency (04_Development/Dependencies.md): this only needs
 * to survive one process, not coordinate across instances.
 */
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const RATE_LIMIT_MAX_REQUESTS = 5;
const rateLimitBuckets = new Map<string, { count: number; windowStart: number }>();

function isRateLimited(key: string): boolean {
  const now = Date.now();
  const bucket = rateLimitBuckets.get(key);

  if (!bucket || now - bucket.windowStart > RATE_LIMIT_WINDOW_MS) {
    rateLimitBuckets.set(key, { count: 1, windowStart: now });
    return false;
  }

  bucket.count += 1;
  return bucket.count > RATE_LIMIT_MAX_REQUESTS;
}

// Periodically forget old buckets so this Map cannot grow without bound.
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of rateLimitBuckets) {
    if (now - bucket.windowStart > RATE_LIMIT_WINDOW_MS) rateLimitBuckets.delete(key);
  }
}, RATE_LIMIT_WINDOW_MS).unref();

/** Caps array/string sizes so a malicious payload can't inflate the prompt or cost. */
function sanitizeAdvisorInput(body: any): { interests?: string[]; goals?: string[]; currentStage?: string; language: string } | null {
  if (!body || typeof body !== "object") return null;

  const asBoundedStringArray = (value: unknown): string[] | undefined => {
    if (!Array.isArray(value)) return undefined;
    return value
      .filter((item): item is string => typeof item === "string")
      .slice(0, 20)
      .map(item => item.trim().slice(0, 100))
      .filter(Boolean);
  };

  const asBoundedString = (value: unknown, maxLength: number): string | undefined => {
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim().slice(0, maxLength);
    return trimmed || undefined;
  };

  return {
    interests: asBoundedStringArray(body.interests),
    goals: asBoundedStringArray(body.goals),
    currentStage: asBoundedString(body.currentStage, 100),
    language: asBoundedString(body.language, 30) || "English"
  };
}

// Lazy-loaded Gemini AI client to prevent crash if key is unset
let aiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI {
  if (!aiClient) {
    const key = process.env.GEMINI_API_KEY;
    if (!key) {
      throw new Error("GEMINI_API_KEY is not configured in the environment.");
    }
    aiClient = new GoogleGenAI({
      apiKey: key,
      httpOptions: {
        headers: {
          "User-Agent": "inspirella-server"
        }
      }
    });
  }
  return aiClient;
}

// API Route: AI-powered Educational Advisor
// Switched off with the client feature (src/featureFlags.ts): set AI_ADVISOR_ENABLED=true to restore it.
app.post("/api/gemini/advisor", async (req, res) => {
  if (process.env.AI_ADVISOR_ENABLED !== "true") {
    res.status(503).json({ message: "The AI explanation is switched off at the moment." });
    return;
  }
  if (isRateLimited(req.ip || "unknown")) {
    res.status(429).json({
      error: "rate_limited",
      message: "Too many advisor requests. Please try again in a few minutes."
    });
    return;
  }

  const sanitized = sanitizeAdvisorInput(req.body);
  if (!sanitized) {
    res.status(400).json({ error: "invalid_request", message: "Malformed request body." });
    return;
  }
  const { interests, goals, currentStage, language } = sanitized;

  try {
    const ai = getGeminiClient();
    
    const prompt = `You are a premium educational consultant at Inspirella.
Analyze the user's profile and provide structured educational paths and options in Switzerland.
User profile:
- Interests: ${interests ? interests.join(", ") : "general exploration"}
- Goals: ${goals ? goals.join(", ") : "understanding the Swiss education system"}
- Current Stage: ${currentStage || "Explorer / All ages"}
- Preferred Language: ${language}

Please write your response formatted as JSON. Return a JSON object with:
{
  "welcomeMessage": "A personal greeting addressing their context and motivations.",
  "suggestedPathTitle": "A highly premium, inspiring title for their custom Swiss path",
  "explanation": "A clean 2-3 sentence overview of their educational landscape in Switzerland.",
  "milestones": [
    {
      "id": "1",
      "title": "A short milestone action title",
      "description": "Specific Swiss education stage or option matching this milestone.",
      "timeframe": "Suggested timeline"
    }
  ],
  "recommendedInstitutions": [
    "Names of 2-3 genuine Swiss institutions, schools, or industries that match their profile"
  ]
}

Ensure the output is strictly valid JSON matching the schema above, and matches their preferred language (${language}). Address the user informally and warmly (German "du", French "tu", Italian "tu").`;

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        systemInstruction: "You are an expert, multilingual expert advisor for Switzerland's double-tracked educational system (academic & vocational)."
      }
    });

    const responseText = response.text || "";
    // Send back parsed JSON
    res.json(JSON.parse(responseText.trim()));
  } catch (error: any) {
    console.error("Gemini Advisor Error:", error);
    // Provide an elegant mock consultations fallback if key is missing or api fails
    res.json({
      welcomeMessage: `Herzlich willkommen! Based on your preference for ${language}, here is our bespoke consultation. Switzerland's double-tracked system offers perfect harmony between vocational apprenticeship (VET) and world-renowned academic routes.`,
      suggestedPathTitle: `Custom Educational Path: Swiss Elite Alignment`,
      explanation: "Swiss education is characterized by strong permeability (Durchlässigkeit) - any level can lead to another. This maximizes options for all stages of life.",
      milestones: [
        {
          "id": "1",
          "title": "Orientation & Canton Alignment",
          "description": "Align your interests with the local canton's office for vocational or academic counseling (BIZ / OPASP).",
          "timeframe": "Month 1"
        },
        {
          "id": "2",
          "title": "Bespoke Admissions Strategy",
          "description": "Prepare candidate files for academic admissions or secure an apprenticeship partner contract.",
          "timeframe": "Month 2-6"
        }
      ],
      recommendedInstitutions: [
        "ETH Zurich / EPFL Lausanne (Academic Elite)",
        "Swiss Vocational Training Institutes (Professional Competence)",
        "Inter-Canton Universities of Applied Sciences (Fachhochschulen)"
      ],
      isFallback: true,
      errorMessage: error.message || "An error occurred with the AI consultant."
    });
  }
});

// Structured error handler: Express's default error page includes a stack
// trace and local file paths (e.g. for a body-parser "payload too large"
// error), which must never reach a client response.
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  console.error("Unhandled request error:", err);
  const status = typeof err?.status === "number" ? err.status : 500;
  res.status(status).json({ error: "request_error", message: "The request could not be processed." });
});

// Short links for social profiles and videos (inspirella.ch/tt): temporary redirects, never cached, so every click counts.
app.get(/^\/(start|tt|ig|yt|fb)\/?$/i, (req, res, next) => {
  const at = req.originalUrl.indexOf("?");
  const target = shortLinkTarget(req.path, at >= 0 ? req.originalUrl.slice(at) : "");
  if (!target) return next();
  res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }).redirect(302, target);
});

// Serve Vite in dev or static in prod
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");

    // Old page addresses (written by the page generator) answer with a permanent redirect.
    let movedPages: Record<string, string> = {};
    try {
      movedPages = JSON.parse(fs.readFileSync(path.join(distPath, "redirects.json"), "utf8"));
    } catch {
      /* no redirects yet */
    }
    // Share-preview images (1200x630) for the pre-rendered pages, drawn on first request and cached by the CDN.
    app.get(/^\/og\/(.+)\.png$/, async (req, res) => {
      try {
        const png = await renderOgImage("/" + req.params[0], distPath);
        if (!png) return res.status(404).type("text/plain").send("No preview for this address");
        res.set({ "Content-Type": "image/png", "Cache-Control": "public, max-age=86400, s-maxage=604800" }).send(png);
      } catch (err) {
        console.error("[og] image failed:", err);
        res.status(500).type("text/plain").send("Preview unavailable");
      }
    });
    app.use((req, res, next) => {
      const target = movedPages[req.path.endsWith("/") ? req.path : req.path + "/"];
      if (target) return res.redirect(301, target);
      if (req.path === "/index.html") return res.redirect(301, "/");
      next();
    });
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          // Pre-rendered pages only change on deploy: let browsers and a CDN
          // (Cloudflare) keep them, so bot traffic rarely reaches this server.
          const p = filePath.replace(/\\/g, "/");
          if (p.includes("/dist/fonts/")) res.setHeader("Cache-Control", "public, max-age=2592000");
          // Vite file names contain a content hash: safe to cache for a year.
          if (p.includes("/dist/assets/")) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          if (
            p.includes("/dist/beruf/") ||
            p.includes("/dist/institution/") ||
            p.includes("/dist/ueber-inspirella/") ||
            p.includes("/dist/bildungssystem/") ||
            p.includes("/dist/fr/") ||
            p.includes("/dist/it/") ||
            p.includes("/dist/en/") ||
            p.includes("/dist/uk/") ||
            p.includes("/dist/impressum/") ||
            p.includes("/dist/datenschutz/") ||
            p.endsWith("/dist/sitemap.xml")
          ) {
            res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=86400");
          }
        }
      })
    );
    // Static pages below the publication threshold have no local version.
    // Redirect only when the corresponding original actually exists.
    app.get(/^\/(en|uk|fr|it)\/(beruf|institution)\/([a-z0-9][a-z0-9-]*)\/?$/, (req, res, next) => {
      const original = "/" + req.params[1] + "/" + req.params[2] + "/";
      const destination = movedPages[original] || original;
      fs.access(path.join(distPath, destination, "index.html"), err => {
        if (err) return next();
        res.redirect(302, destination);
      });
    });
    // A file address with a stray trailing slash (/llms.txt/, /sitemap.xml/) used to
    // fall through to the app shell. Send it to the real file instead.
    app.get(/^\/(.+\.[a-z0-9]{2,5})\/+$/i, (req, res) => {
      res.redirect(301, "/" + req.params[0]);
    });
    // The app is a single page at "/": it has no other addresses of its own. Anything
    // else that is not a file or a pre-rendered page is a real 404 (not the app shell
    // with status 200, which search engines index as a "soft 404").
    // The app's own pages have real addresses (/pathmap/, /ressourcen/ ...): they all serve the app shell.
    const appPaths = new Map<string, string>(Object.entries(TAB_PATHS).map(([tab, p]) => [p, tab]));
    app.get("*", (req, res, next) => {
      const normalised = req.path.endsWith("/") ? req.path : req.path + "/";
      const tab = appPaths.get(normalised);
      if (!tab || tab === "home") return next();
      // Private areas must not be indexed.
      if (PROTECTED_TABS.includes(tab) || tab === "login" || tab === "onboarding") res.setHeader("X-Robots-Tag", "noindex");
      res.sendFile(path.join(distPath, "index.html"));
    });
    app.get("*", (req, res) => {
      if (req.path === "/" || req.path === "/index.html") {
        res.sendFile(path.join(distPath, "index.html"));
        return;
      }
      const notFound = path.join(distPath, "404.html");
      res.status(404).sendFile(notFound, err => {
        if (err && !res.headersSent) res.status(404).sendFile(path.join(distPath, "index.html"));
      });
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Inspirella server booted successfully on port ${PORT}`);
  });
}

startServer();
