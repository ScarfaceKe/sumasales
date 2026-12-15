/**
 * Sumasales WhatsApp Bridge — Baileys session + HTTP send API.
 *
 * WHY: distributors receive the 3-hour lead digests and Monday-morning
 * weekly reports on WhatsApp. The Baileys (WhatsApp Web protocol) bridge
 * sends that transactional traffic over the distributor-facing business
 * number at zero per-message cost. Twilio has been removed entirely —
 * this bridge is the ONLY channel (owner's cost rule).
 *
 * ANTI-BAN DESIGN (this number is a business asset — protect it):
 *  - Outbound-only, OPTED-IN traffic: we only message distributor phone
 *    numbers that the distributor registered themselves for alerts.
 *  - Hard rate limit: MAX_SENDS_PER_HOUR, enforced by a token bucket.
 *  - Randomized human-like delays between sends (MIN/MAX_GAP_MS).
 *  - A queue that NEVER bursts: one message on the wire at a time.
 *  - Connection warm-up: first send waits until the socket is "open" for
 *    WARMUP_MS so a fresh boot doesn't fire instantly on connect.
 *  - If WhatsApp disconnects with a logged-out 401, the bridge goes into
 *    PAIRED_REQUIRED state and refuses to send until re-paired (a dead
 *    session must never silently drop or spam).
 *
 * RUN (Render worker / any Node host):
 *   node worker/whatsapp-bridge.mjs
 * Env:
 *   PORT            — HTTP listen port (Render injects this)
 *   WA_SHARED_SECRET— shared secret required in X-WA-Secret for every call
 *   WA_SESSION_DIR  — where Baileys creds persist (default ./wa-session)
 *
 * Pair once: on first boot a QR prints in the logs; scan it with the
 * business WhatsApp (Linked devices). The session then persists on disk.
 *
 * ENDPOINTS (all secret-guarded except /health):
 *   GET  /health     — ok/paired/registered/queue/bucket + session diagnostics
 *   GET  /session    — session dir file list (names+sizes) for pairing triage
 *   GET  /qr         — latest pairing QR as PNG (header-guarded; fetched by
 *                      the admin panel through a password-gated Convex action,
 *                      so the secret never travels in a URL)
 *   POST /reconnect  — drop dead socket + pending backoff, start fresh socket
 *                      NOW (mints a fresh QR immediately; no restart needed)
 *   POST /pair-code  — link by PHONE NUMBER instead of QR: {phone} → an 8-char
 *                      code the owner types on their phone (WhatsApp → Linked
 *                      devices → Link a device → "Link with phone number").
 *                      Baileys' requestPairingCode; the code itself is only
 *                      ever returned to the secret-guarded caller.
 *   POST /send       — send one text (queued, rate-limited, deduped)
 *   POST /send-batch — up to 50 {to,text} for digest fan-out
 *
 * ONE MESSAGE PER NUMBER PER WINDOW (owner's rule, 21 Oct): callers pass an
 * `idempotencyKey` (`<number>:<digest|monday|daily>:<slot>`, built in
 * src/convex/waOutboxPolicy.ts). The bridge keeps a durable ledger of keys it
 * has actually SENT (persisted next to the session, 36h TTL) and refuses to
 * deliver one twice:
 *
 *   key already SENT  → 200 {ok:true, deduped:true}   (nothing re-sent)
 *   key still QUEUED  → 409 {ok:false}                (nothing re-sent)
 *
 * That is what makes a Convex retry harmless. The app only retries when the
 * HTTP answer was lost, so the old pending-only text dedupe (a job already
 * handed to the socket was invisible) used to let the identical good morning
 * go out two or three times in one morning.
 */
import express from "express";
import { makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion, DisconnectReason } from "@whiskeysockets/baileys";
import pino from "pino";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const PORT = Number(process.env.PORT || 8787);
const SECRET = process.env.WA_SHARED_SECRET || "";
const SESSION_DIR = process.env.WA_SESSION_DIR || "./wa-session";

// ─── Anti-ban guardrails ────────────────────────────────────────────────────
const MAX_SENDS_PER_HOUR = 120; // transactional alerts, not marketing blasts
const MIN_GAP_MS = 3_000; // minimum 3s between two sends...
const MAX_GAP_MS = 9_000; // ...plus jitter up to 9s → human-like cadence
const WARMUP_MS = 20_000; // after (re)connect, wait before the first send
const QUEUE_MAX = 500; // shed load beyond this rather than burst later

const logger = pino({ level: process.env.LOG_LEVEL || "warn" });

let sock = null;
let paired = false; // credentials exist and socket is usable
let openSince = 0; // Date.now() when the socket last became open
let restarting = false;
let reconnectAttempt = 0; // reset on successful open
let lastQr = null; // latest pairing QR (served at /qr)
let lastQrAt = 0; // when that QR arrived — WhatsApp kills a QR after ~60s, so a
// stale one must never be served again (scanning a dead QR links nothing,
// which is exactly the "QR not linking" failure the owner hit).
const QR_FRESH_MS = 50_000;
let pairingCode = null; // live phone-number pairing code (never exposed on /health)
let pairingCodePhone = null;
let pairingCodeAt = 0;
let reconnectTimer = null; // pending backoff timer (cleared by /reconnect)
let reconnectInFlight = false; // /reconnect re-entrancy guard
let authState = null; // last-loaded Baileys auth state (for /health diagnostics)
let lastSessionError = null; // why the last startSocket() failed, if it did

/** Token bucket + randomized-gap queue. One message on the wire at a time. */
const queue = [];
let draining = false;

// ─── Delivered-key ledger (survives a restart) ─────────────────────────────
// Only keys that ACTUALLY went out are recorded, so a queued-but-never-sent
// message can still be retried by the app. Bounded by TTL + a hard cap so the
// file stays tiny at 300k users.
const SENT_KEYS_FILE = path.join(SESSION_DIR, "sent-keys.json");
const SENT_KEY_TTL_MS = 36 * 60 * 60 * 1000;
const SENT_KEYS_MAX = 5000;
const sentKeys = new Map();
let sentKeysTimer = null;

function loadSentKeys() {
  try {
    const raw = JSON.parse(fs.readFileSync(SENT_KEYS_FILE, "utf8"));
    const now = Date.now();
    for (const [key, at] of Object.entries(raw || {})) {
      if (typeof at === "number" && now - at < SENT_KEY_TTL_MS) sentKeys.set(key, at);
    }
  } catch {
    // No ledger yet (first boot) or unreadable — start clean.
  }
}

loadSentKeys();

function persistSentKeys() {
  if (sentKeysTimer) return;
  // Debounced: a digest fan-out records a burst of keys, we write once.
  sentKeysTimer = setTimeout(() => {
    sentKeysTimer = null;
    try {
      fs.mkdirSync(SESSION_DIR, { recursive: true });
      fs.writeFileSync(SENT_KEYS_FILE, JSON.stringify(Object.fromEntries(sentKeys)));
    } catch (err) {
      logger.warn(`could not persist sent keys: ${err?.message || err}`);
    }
  }, 2000);
  sentKeysTimer.unref?.();
}

function keyAlreadySent(key) {
  const at = sentKeys.get(key);
  if (!at) return false;
  if (Date.now() - at >= SENT_KEY_TTL_MS) {
    sentKeys.delete(key);
    return false;
  }
  return true;
}

function rememberSentKey(key) {
  if (!key) return;
  sentKeys.set(key, Date.now());
  // Drop expired entries first, then the oldest beyond the cap.
  const now = Date.now();
  for (const [k, at] of sentKeys) {
    if (now - at >= SENT_KEY_TTL_MS) sentKeys.delete(k);
  }
  while (sentKeys.size > SENT_KEYS_MAX) {
    const oldest = sentKeys.keys().next().value;
    if (oldest === undefined) break;
    sentKeys.delete(oldest);
  }
  persistSentKeys();
}

/** Accept only a sane key — anything else behaves like "no key". */
function normalizeKey(raw) {
  if (typeof raw !== "string") return null;
  const key = raw.trim().slice(0, 200);
  return key.length > 0 ? key : null;
}
let bucket = MAX_SENDS_PER_HOUR;
setInterval(() => {
  bucket = Math.min(MAX_SENDS_PER_HOUR, bucket + Math.ceil(MAX_SENDS_PER_HOUR / 12)); // refill per 5 min
}, 5 * 60 * 1000);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function drain() {
  if (draining) return;
  draining = true;
  while (queue.length > 0) {
    if (!paired || !sock) {
      // Not sendable right now — leave items queued (bounded) and retry later.
      await sleep(15_000);
      continue;
    }
    // Warm-up guard: a freshly opened socket waits before its first send.
    if (Date.now() - openSince < WARMUP_MS) {
      await sleep(WARMUP_MS - (Date.now() - openSince));
    }
    if (bucket <= 0) {
      logger.warn("rate-limit: hourly bucket empty, holding queue");
      await sleep(60_000);
      continue;
    }
    const job = queue.shift();
    try {
      await sock.sendMessage(job.jid, { text: job.text });
      bucket -= 1;
      // Remember the key only AFTER the message is on the wire: a queued job
      // that never sends must stay retryable by the app.
      rememberSentKey(job.key);
      job.resolve({ ok: true });
      // Randomized human-like gap between sends.
      await sleep(MIN_GAP_MS + Math.floor(Math.random() * (MAX_GAP_MS - MIN_GAP_MS)));
    } catch (err) {
      job.resolve({ ok: false, error: err?.message || String(err) });
      await sleep(MIN_GAP_MS);
    }
  }
  draining = false;
}

/** Normalize any distributor number to the WhatsApp JID format. */
function toJid(phone) {
  const digits = String(phone).replace(/[^0-9]/g, "");
  // 07XXXXXXXX / 7XXXXXXXX (Kenya) → 2547XXXXXXXX; otherwise trust the input.
  const intl = digits.startsWith("0")
    ? `254${digits.slice(1)}`
    : digits.startsWith("7") || digits.startsWith("1")
      ? `254${digits}`
      : digits;
  // WhatsApp JIDs are 7–15 digits; anything else is garbage (a stray "0",
  // a letter-swallowed number) and would poison the session's reputation.
  if (intl.length < 7 || intl.length > 15) return null;
  return `${intl}@s.whatsapp.net`;
}

async function startSocket() {
  let state, saveCreds;
  try {
    ({ state, saveCreds } = await useMultiFileAuthState(SESSION_DIR));
    lastSessionError = null;
  } catch (err) {
    // Unreadable/unwritable session dir (e.g. disk not mounted) — surface it
    // on /health instead of crashing the whole service.
    lastSessionError = err?.message || String(err);
    console.error("[wa-bridge] session dir error:", lastSessionError);
    return null;
  }
  authState = state;
  paired = !!(state.creds?.registered);
  const { version } = await fetchLatestBaileysVersion();

  sock = makeWASocket({
    version,
    logger,
    auth: state,
    printQRInTerminal: false, // we render pairing via logs + /qr endpoint
    browser: ["Sumasales", "Chrome", "1.0.0"],
    markOnlineOnConnect: false, // never advertise presence — quieter is safer
    syncFullHistory: false,
  });

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr && !paired) {
      lastQr = qr;
      lastQrAt = Date.now();
      console.log("\n══════════════════════════════════════════════════");
      console.log("📱 PAIR THE BRIDGE: WhatsApp → Settings → Linked");
      console.log("   devices → Link a device → scan the QR below,");
      console.log("   or use the admin panel's Scale Pulse pin → Show pairing QR.");
      console.log("══════════════════════════════════════════════════\n");
      try {
        const { default: qrcodeTerminal } = await import("qrcode-terminal");
        qrcodeTerminal.generate(qr, { small: true });
      } catch {
        console.log("(install qrcode-terminal to render the QR in logs)");
      }
    }

    if (connection === "open") {
      openSince = Date.now();
      paired = true;
      reconnectAttempt = 0;
      lastQr = null;
      lastQrAt = 0;
      pairingCode = null;
      pairingCodePhone = null;
      pairingCodeAt = 0;
      console.log(`[wa-bridge] connected at ${new Date().toISOString()} — send queue active`);
    }

    if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      const loggedOut = code === DisconnectReason.loggedOut;
      paired = false;
      openSince = 0;
      if (loggedOut) {
        console.error("[wa-bridge] session LOGGED OUT — re-pair required (QR will print on next start)");
        restarting = false; // do not auto-reconnect a logged-out session
        return;
      }
      // Transient drops: exponential backoff, capped at 5 minutes.
      reconnectAttempt += 1;
      const delay = Math.min(300_000, 5_000 * 2 ** (reconnectAttempt - 1));
      console.log(`[wa-bridge] disconnected (code ${code ?? "?"}) — reconnecting in ${Math.round(delay / 1000)}s`);
      if (!restarting) {
        restarting = true;
        reconnectTimer = setTimeout(async () => {
          reconnectTimer = null;
          restarting = false;
          await startSocket();
        }, delay);
      }
    }
  });

  return sock;
}

// ─── HTTP API (shared-secret protected) ─────────────────────────────────────
const app = express();
app.use(express.json({ limit: "256kb" }));

function authGuard(req, res, next) {
  if (!SECRET) {
    return res.status(503).json({ ok: false, error: "WA_SHARED_SECRET not configured" });
  }
  if (req.header("x-wa-secret") !== SECRET) {
    return res.status(401).json({ ok: false, error: "unauthorized" });
  }
  next();
}

/** Names only — never file contents. Diagnoses a lost session at a glance. */
function sessionFileList() {
  try {
    return fs.readdirSync(SESSION_DIR).slice(0, 50);
  } catch {
    return null; // dir unreadable → disk not mounted / not created yet
  }
}

function freshQr() {
  if (!lastQr) return null;
  if (Date.now() - lastQrAt > QR_FRESH_MS) return null; // expired — never serve a dead QR
  return lastQr;
}

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    paired,
    registered: !!(authState?.creds?.registered),
    qrPending: !!freshQr(),
    pairingCodePending: !!pairingCode,
    queue: queue.length,
    sentKeys: sentKeys.size,
    bucket,
    uptimeSec: Math.floor(process.uptime()),
    sessionDir: SESSION_DIR,
    sessionFiles: sessionFileList(),
    lastSessionError,
  });
});

app.get("/qr", async (req, res) => {
  // Convenience: render the pairing QR as PNG for the admin panel, which
  // fetches this server-side with the X-WA-Secret header. Header-only on
  // purpose: the secret must never end up in a browser URL, history or log.
  if (!SECRET || req.header("x-wa-secret") !== SECRET) {
    return res.status(401).send("unauthorized");
  }
  // The latest QR is re-requested by starting a fresh socket when none is
  // live; Baileys prints it via our connection handler. We serve the last
  // captured one from memory.
  // A QR lives only ~60s. Serving a stale one is worse than none: the phone
  // camera accepts the scan and nothing happens — the "QR not linking" bug.
  // Expired (or never minted) → 404, which is exactly what makes the admin
  // panel call /reconnect and mint a fresh one.
  const qr = freshQr();
  if (!qr) return res.status(404).send("No fresh QR pending — already paired or starting up.");
  try {
    const { default: QRCode } = await import("qrcode");
    const png = await QRCode.toBuffer(qr, { width: 480 });
    res.type("image/png").send(png);
  } catch {
    res.status(500).send("qrcode package not installed");
  }
});

app.get("/session", authGuard, (_req, res) => {
  // Richer diagnostics than /health for pairing troubleshooting: what is on
  // disk (names + sizes, never contents), whether the stored creds look
  // registered, and any session-dir error. A healthy paired session shows
  // creds.json + noise-*.bin / session-*.bin files and registered:true.
  let files = null;
  try {
    files = fs
      .readdirSync(SESSION_DIR)
      .map((f) => {
        try {
          return `${f} (${fs.statSync(path.join(SESSION_DIR, f)).size}b)`;
        } catch {
          return f;
        }
      })
      .slice(0, 50);
  } catch {
    files = null; // dir unreadable → disk problem, see lastSessionError
  }
  res.json({
    ok: true,
    paired,
    registered: !!(authState?.creds?.registered),
    sessionDir: SESSION_DIR,
    files,
    lastSessionError,
    qrPending: !!freshQr(),
  });
});

app.post("/reconnect", authGuard, async (_req, res) => {
  // Mint a fresh QR immediately: tears down any dead socket and pending
  // backoff, then starts a new socket NOW. Replaces "Manual Deploy → Restart"
  // as the way to beat the ~60s QR expiry — no redeploy, no 5-minute wait.
  if (paired) {
    return res.json({ ok: true, paired: true, note: "already connected — no reconnect needed" });
  }
  if (reconnectInFlight) {
    return res.json({ ok: true, note: "reconnect already in progress — QR arrives in seconds" });
  }
  reconnectInFlight = true;
  try {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    restarting = false;
    lastQr = null; // never serve a stale QR after a manual reconnect
    lastQrAt = 0;
    pairingCode = null;
    pairingCodePhone = null;
    pairingCodeAt = 0;
    // Detach old socket listeners first so its close event can't schedule
    // another backoff reconnect behind our backs.
    try { sock?.ev?.removeAllListeners?.(); } catch {}
    try { sock?.end?.(new Error("manual reconnect")); } catch {}
    sock = null;
    const started = await startSocket();
    if (!started) {
      return res.status(500).json({ ok: false, error: lastSessionError || "socket failed to start" });
    }
    return res.json({ ok: true, note: "fresh QR incoming — it appears in the logs within seconds and in the admin panel's pairing card" });
  } finally {
    reconnectInFlight = false;
  }
});

app.post("/pair-code", authGuard, async (req, res) => {
  // LINK BY PHONE NUMBER — the alternative to scanning a QR. The owner types
  // their business number here; Baileys asks WhatsApp for an 8-character code;
  // the owner then types that code on the phone (WhatsApp → Linked devices →
  // Link a device → "Link with phone number instead"). No camera scan needed,
  // so this works even when the QR path fails (same phone, bright light, …).
  //
  // Secret-guarded like every other pairing call, and the code is returned
  // ONLY in this response — never on the public /health.
  if (paired) {
    return res.json({ ok: true, paired: true, note: "already connected — no pairing code needed" });
  }
  const raw = String((req.body || {}).phone || "").replace(/[^0-9]/g, "");
  // Kenya first (07… / 7… → 2547…), then the shared JID length sanity check.
  const intl = !raw ? ""
    : raw.startsWith("0") ? `254${raw.slice(1)}`
    : raw.startsWith("7") || raw.startsWith("1") ? `254${raw}`
    : raw;
  if (intl.length < 10 || intl.length > 15) {
    return res.status(400).json({ ok: false, error: "type the full WhatsApp number, e.g. 0712345678 or 254712345678" });
  }
  // Baileys emits a QR and waits on companion_hello either way; the pairing
  // code rides the same socket. Wait briefly for a live socket if needed.
  for (let i = 0; i < 10 && !sock; i++) await sleep(500);
  if (!sock) {
    return res.status(503).json({ ok: false, error: "bridge socket not ready yet — wait a few seconds and press the button again" });
  }
  try {
    const code = await sock.requestPairingCode(intl);
    const formatted = String(code).replace(/(.{4})(?=.)/g, "$1-");
    pairingCode = code;
    pairingCodePhone = intl;
    pairingCodeAt = Date.now();
    console.log(`[wa-bridge] pairing code issued for …${intl.slice(-4)} (expires in a few minutes)`);
    return res.json({ ok: true, code, formatted, phone: intl });
  } catch (err) {
    console.error("[wa-bridge] /pair-code failed:", err?.message || err);
    return res.status(502).json({ ok: false, error: "WhatsApp refused the pairing code — wait a minute and try again" });
  }
});

app.post("/send", authGuard, async (req, res) => {
  const { to, text } = req.body || {};
  if (!to || !text || typeof text !== "string") {
    return res.status(400).json({ ok: false, error: "to (phone) and text are required" });
  }
  if (text.length > 3800) {
    return res.status(400).json({ ok: false, error: "text too long (max 3800 chars)" });
  }
  // Queue-full check happens at ENQUEUE time (before awaiting) so a full
  // queue rejects immediately instead of accepting and failing on drain —
  // that path would hand Convex a 200-ok-then-error and look like a drop.
  if (queue.length >= QUEUE_MAX) {
    return res.status(429).json({ ok: false, error: "queue full — try again shortly" });
  }
  const jid = toJid(to);
  if (!jid) {
    return res.status(400).json({ ok: false, error: `invalid phone number: "${to}"` });
  }
  const key = normalizeKey(req.body?.idempotencyKey);
  // ALREADY DELIVERED: the exact message for this number+window is on the
  // phone. Answer the retry as a success WITHOUT sending again.
  if (key && keyAlreadySent(key)) {
    return res.json({ ok: true, deduped: true });
  }
  // STILL QUEUED behind an earlier identical send: refuse, but do not claim
  // delivery — the app will re-check and this job may still go out.
  if (key ? queue.some((j) => j.key === key) : queue.some((j) => j.jid === jid && j.text === text)) {
    if (key) return res.status(409).json({ ok: false, error: "duplicate already queued" });
    return res.json({ ok: true, deduped: true });
  }
  const result = await new Promise((resolve) => {
    queue.push({ jid, text, key, resolve });
    if (queue.length === 1) void drain();
  });
  res.json(result);
});

app.post("/send-batch", authGuard, async (req, res) => {
  // Multi-recipient convenience for the 3-hour digest fan-out.
  const { messages } = req.body || {};
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ ok: false, error: "messages: [{to, text}] required" });
  }
  if (messages.length > 50) {
    return res.status(400).json({ ok: false, error: "max 50 messages per batch call" });
  }
  const results = [];
  for (const m of messages) {
    if (!m?.to || !m?.text) {
      results.push({ ok: false, error: "invalid item" });
      continue;
    }
    // Same enqueue-time guards as /send: reject full-queue and invalid
    // numbers immediately; dedupe identical pending jobs (cron retries).
    if (queue.length >= QUEUE_MAX) {
      results.push({ ok: false, error: "queue full" });
      continue;
    }
    const jid = toJid(m.to);
    if (!jid) {
      results.push({ ok: false, error: `invalid phone: "${m.to}"` });
      continue;
    }
    const key = normalizeKey(m.idempotencyKey);
    // Same two guards as /send — a delivered window is never repeated, and a
    // queued one is reported honestly instead of as a success.
    if (key && keyAlreadySent(key)) {
      results.push({ ok: true, deduped: true });
      continue;
    }
    if (key ? queue.some((j) => j.key === key) : queue.some((j) => j.jid === jid && j.text === m.text)) {
      results.push({ ok: false, error: "duplicate already queued" });
      continue;
    }
    const r = await new Promise((resolve) => {
      queue.push({ jid, text: m.text, key, resolve });
      if (queue.length === 1) void drain();
    });
    results.push(r);
  }
  res.json({ ok: true, results });
});

// Number-existence check for profile setup: "is this number ON WhatsApp?"
// Uses Baileys' onWhatsApp query — a REAL existence check against the
// network, not a regex. Read-only, no message is sent. The result is NOT
// cached here: the Convex layer debounces and rate-limits callers.
app.post("/check", authGuard, async (req, res) => {
  const { to } = req.body || {};
  const jid = toJid(to);
  if (!jid) {
    return res.status(400).json({ ok: false, error: `invalid phone number: "${to}"` });
  }
  if (!sock || !paired) {
    return res.status(503).json({ ok: false, error: "bridge not paired" });
  }
  try {
    // onWhatsApp returns [{ jid, exists }] — exists=false means the number
    // has no WhatsApp account (typo, wrong country, or not installed).
    const result = await sock.onWhatsApp(jid);
    const hit = Array.isArray(result) ? result[0] : null;
    return res.json({ ok: true, exists: !!hit?.exists, jid: hit?.jid ?? jid });
  } catch (err) {
    console.error("[wa-bridge] /check failed:", err?.message || err);
    return res.status(502).json({ ok: false, error: "check failed" });
  }
});


if (!SESSION_DIR.startsWith("/")) {
  // A relative session dir lives on ephemeral storage (on Render): every
  // deploy wipes it and the pairing silently dies. This cost us a full day
  // once — make it impossible to miss at boot.
  console.warn(`[wa-bridge] ⚠️ WA_SESSION_DIR="${SESSION_DIR}" is RELATIVE — on Render this is EPHEMERAL storage and the session will be lost on every deploy. Set an absolute path like /var/data/wa-session.`);
}

app.listen(PORT, "0.0.0.0", () => {
  console.log(`[wa-bridge] listening on 0.0.0.0:${PORT}`);
  startSocket().catch((err) => {
    console.error("[wa-bridge] failed to start:", err?.message || err);
    process.exit(1);
  });
});
