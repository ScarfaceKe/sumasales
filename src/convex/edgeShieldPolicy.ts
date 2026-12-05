/**
 * EDGE SHIELD — pure policy module (no Convex imports).
 *
 * The Sumasales attack story, from the owner: 14,000 login requests in one
 * night that were not users (credential stuffing at ~200/min), scrapers
 * hammering the pricing page every 3 seconds, and automated scanners probing
 * for vulnerabilities. This module defines WHAT to block and WHEN; the Convex
 * wiring lives in edgeShield.ts + http.ts. Pure functions so it is
 * unit-testable (edgeShieldPolicy.test.ts) and never touches the DB.
 *
 * Why this shape instead of a CDN WAF: Convex has no user-configurable edge
 * firewall. Its HTTP router IS the last gate in front of every backend call —
 * the guard here runs at that gate, before any handler logic (and before any
 * DB read) — plus per-attempt throttle hooks on the login functions
 * themselves, which are called over the WebSocket function protocol where an
 * HTTP router never sees them.
 */

// ─── Rate-limit rules (per-IP sliding window) ───────────────────────────────

export type ShieldRule = {
  name: string;
  max: number; // max requests…
  windowMs: number; // …per this window
  blockMs: number; // once exceeded, block the IP this long
};

/** Authentication endpoints: login, sign-up, password reset, admin gate. */
export const AUTH_RULE: ShieldRule = {
  name: "auth",
  max: 8,
  windowMs: 60_000,
  blockMs: 15 * 60_000,
};

/** High-value pages: pricing, checkout, store, admin panel HTML/API. */
export const HIGH_VALUE_RULE: ShieldRule = {
  name: "high-value",
  max: 30,
  windowMs: 60_000,
  blockMs: 10 * 60_000,
};

/** Media ingest API — keys are already required; this stops key-brute-force. */
export const INGEST_RULE: ShieldRule = {
  name: "ingest",
  max: 20,
  windowMs: 60_000,
  blockMs: 10 * 60_000,
};

/** Webhooks — signature-verified already, but a flood is still hostile. */
export const WEBHOOK_RULE: ShieldRule = {
  name: "webhook",
  max: 120,
  windowMs: 60_000,
  blockMs: 10 * 60_000,
};

/** Everything else on convex.site: a hard global abuse ceiling. */
export const DEFAULT_RULE: ShieldRule = {
  name: "default",
  max: 60,
  windowMs: 60_000,
  blockMs: 5 * 60_000,
};

/**
 * Classify a convex.site request path into its rate-limit rule. Order
 * matters — first match wins.
 */
export function ruleForPath(path: string): ShieldRule {
  const p = path.toLowerCase();
  if (
    p.startsWith("/api/auth") ||
    p.includes("signin") ||
    p.includes("signout") ||
    p.includes("password") ||
    p.includes("reset")
  ) {
    return AUTH_RULE;
  }
  if (p.startsWith("/api/media")) return INGEST_RULE;
  if (
    p.startsWith("/webhook") ||
    p.startsWith("/openreply") ||
    p.startsWith("/zernio") ||
    p.startsWith("/tiktok") ||
    p.startsWith("/paperclip") ||
    p.startsWith("/facebook/data-deletion")
  ) {
    return WEBHOOK_RULE;
  }
  if (p.startsWith("/store") || p.startsWith("/admin")) return HIGH_VALUE_RULE;
  return DEFAULT_RULE;
}

// ─── WAF: known attack patterns (OWASP top-10 core patterns) ────────────────

export type WafHit = { kind: string; snippet: string };

/** Each rule: regex + what it catches. Applied to URL, query and JSON body. */
const WAF_RULES: { kind: string; re: RegExp }[] = [
  // SQL injection — stacked/boolean/UNION/classic payloads
  {
    kind: "sql-injection",
    re:
      /(\bunion\b[\s\S]{0,40}?\bselect\b)|(\bselect\b[\s\S]{0,40}?\bfrom\b[\s\S]{0,40}?\bwhere\b)|('\s*or\s*'?\d)/i,
  },
  // SQL comment / stacked-query signatures
  {
    kind: "sql-injection",
    re: /(--\s*$)|(;+\s*drop\b)|(;+\s*delete\b\s+from)|(\bxp_cmdshell\b)|(\/\*![0-9]{5})/i,
  },
  // XSS — script injection, event handlers, javascript: URIs
  {
    kind: "xss",
    re: /(<script[\s>])|(javascript:[^"']*\()|(\bon(error|load|click|mouseover)\s*=)|(document\.cookie)|(fromcharcode)/i,
  },
  // Path traversal — ../ escapes and /etc/passwd style probes
  {
    kind: "path-traversal",
    re: /(\.\.\/|\.\.\\)|((^|\/)(etc\/passwd|proc\/self|windows\/win\.ini))/i,
  },
  // Command injection metacharacters against shell-shaped endpoints
  {
    kind: "command-injection",
    re: /(\|\s*(cat|id|whoami|curl|wget)\b)|(&&\s*(cat|id|whoami)\b)|(\$\((id|whoami|cat)\))/i,
  },
  // Scanner fingerprints — well-known vuln-scanner probe paths/patterns
  {
    kind: "scanner-probe",
    re:
      /(\/\.env\b)|(\/\.git\/)|(\/wp-(admin|login|content)|\/wp-config)|(\/phpmyadmin)|(\/vendor\/(phpunit|laravel))|(\/\.aws\/)|(\/actuator\/)/i,
  },
  // SSRF probes targeting cloud metadata endpoints
  {
    kind: "ssrf-probe",
    re: /(169\.254\.169\.254)|(metadata\.google\.internal)/i,
  },
  // Log4Shell-style JNDI injection
  {
    kind: "jndi-injection",
    re: /(\$\{jndi:)/i,
  },
];

/** Scan any text for attack signatures. First hit wins; null when clean. */
export function wafScan(text: string): WafHit | null {
  if (!text || text.length < 4) return null;
  const scan = text.length > 20_000 ? text.slice(0, 20_000) : text;
  for (const rule of WAF_RULES) {
    const m = scan.match(rule.re);
    if (m) return { kind: rule.kind, snippet: m[0].slice(0, 120) };
  }
  return null;
}

/**
 * Full WAF verdict for an HTTP request's observable surface.
 * `body` is the already-parsed request body (any JSON-able value).
 */
export function wafInspect(
  method: string,
  path: string,
  query: string,
  body: unknown,
): WafHit | null {
  // Path + query first — cheapest, catches traversal + query-string injection.
  const urlHit = wafScan(`${decodeURIComponent(path)}?${decodeURIComponent(query)}`);
  if (urlHit) return urlHit;
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return null;
  if (body === undefined || body === null) return null;
  try {
    const bodyText = typeof body === "string" ? body : JSON.stringify(body);
    return wafScan(bodyText);
  } catch {
    // Circular/unserializable body — nothing to scan.
    return null;
  }
}

// ─── Bot management (fingerprint + behavior) ────────────────────────────────

export type BotVerdict = {
  score: number; // 0 = human, higher = more bot-like
  reasons: string[];
  block: boolean; // hard block regardless of score (empty UA on POST, etc.)
  challenge: boolean; // soft-flag: log + watch (no interactive challenge exists on Convex)
};

/** Hard-block: dedicated attack/scan tooling — no legitimate use here. */
const BOT_TOOL_BLOCKLIST = [
  "sqlmap", "nikto", "nmap", "masscan", "zgrab", "nuclei", "dirbuster",
  "gobuster", "wfuzz", "ffuf", "hydra", "metasploit", "acunetix", "nessus",
  "openvas", "wpscan", "burp",
];

/**
 * Generic HTTP clients (curl, wget, python, axios…). Challenged — scored up,
 * logged, counted against rate limits — but NOT hard-blocked: the owner's own
 * UGC video factory and ops scripts call the media API with such clients.
 * They authenticate with X-API-Key; the UA is only a signal here.
 */
const BOT_CLIENT_SIGNALS = [
  "curl/", "wget", "python-requests", "python-urllib", "scrapy", "httpclient",
  "okhttp", "go-http-client", "java/", "libwww", "perl/", "aiohttp",
  "node-fetch", "axios/",
];

/**
 * Bot score for a request. Signals:
 *  - missing/blank User-Agent on a POST  → hard block
 *  - known attack-tool fingerprints      → hard block
 *  - generic/bot-flavored UA on a GET    → challenge (log + block if repeated)
 *  - no browser headers (Accept, Accept-Language) → strong bot signal
 */
export function botInspect(
  method: string,
  userAgent: string,
  accept: string | null,
  acceptLanguage: string | null,
): BotVerdict {
  const ua = (userAgent || "").toLowerCase();
  const reasons: string[] = [];
  let score = 0;

  if (!ua || ua.length < 5) {
    // Browsers ALWAYS send a UA. Empty UA + write method = pure automation.
    return {
      score: 100,
      reasons: ["no-user-agent"],
      block: method !== "GET",
      challenge: method === "GET",
    };
  }

  for (const tool of BOT_TOOL_BLOCKLIST) {
    if (ua.includes(tool)) {
      return { score: 100, reasons: [`tool:${tool}`], block: true, challenge: false };
    }
  }
  for (const client of BOT_CLIENT_SIGNALS) {
    if (ua.includes(client)) {
      score += 45;
      reasons.push(`client:${client}`);
    }
  }

  // Bot-flavored but possibly benign (monitoring, previews, headless browsers).
  if (/(bot|crawl|spider|slurp|headless|phantom|puppeteer|playwright|preview)/.test(ua)) {
    score += 40;
    reasons.push("bot-ua");
  }

  // Real browsers always send Accept; scripts frequently skip it.
  if (!accept || accept.length < 3) {
    score += 25;
    reasons.push("no-accept-header");
  }
  if (!acceptLanguage || acceptLanguage.length < 2) {
    score += 10;
    reasons.push("no-accept-language");
  }
  if (!/mozilla|applewebkit|gecko|chrome|safari|firefox/.test(ua)) {
    score += 30;
    reasons.push("non-browser-ua");
  }

  return { score, reasons, block: false, challenge: score >= 40 };
}

// ─── Block list persistence shape ───────────────────────────────────────────

export type BlockKind =
  | "rate-limit" // exceeded a per-IP rule
  | "waf" // attack pattern detected
  | "bot" // automation fingerprint
  | "manual"; // admin unblocked manually / admin blocked by hand

export type BlockedIp = {
  ip: string;
  kind: BlockKind;
  reason: string; // rule name / WAF kind / tool name — one short string
  blockedAt: number;
  expiresAt: number;
  strikes: number; // repeat offenders escalate block duration
};

/**
 * Escalating strikes: each re-offense after expiry multiplies the block
 * duration. 1st = base, 2nd = 2x, 3rd+ = 4x. Caps so a permanent mistake
 * can't brick a shared office NAT forever — max 1 day.
 */
export function nextBlockDuration(strikes: number, base: ShieldRule): number {
  const multiplier = strikes <= 1 ? 1 : strikes === 2 ? 2 : 4;
  return Math.min(base.blockMs * multiplier, 24 * 60 * 60_000);
}

/** Which IP to count for a request. First-hop header only (Convex-injected). */
export function clientIpFromHeaders(h: Headers): string {
  const xff = h.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim().slice(0, 60);
  return h.get("cf-connecting-ip") || h.get("x-real-ip") || "unknown";
}
