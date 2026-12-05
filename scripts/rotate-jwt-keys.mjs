// Generates a fresh RSA keypair for Convex Auth session signing.
//
// WHY THIS EXISTS
// ---------------
// The deployment used to carry a private key committed to the repository, and
// src/convex/authKeys.ts used to install it as a fallback. That has been
// removed. The signing key now lives ONLY in the deployment's environment, so
// rotating it means generating a new pair here and setting both variables.
//
// WHAT IT PRINTS
// --------------
// A public fingerprint and nothing else. No private key material is ever
// written to stdout, so running this cannot leak the key into a terminal
// scrollback or a chat transcript.
//
// USAGE
//   node scripts/rotate-jwt-keys.mjs
//   npx convex env set JWT_PRIVATE_KEY --from-file .jwt-rotation/jwt_private.txt
//   npx convex env set JWKS            --from-file .jwt-rotation/jwks.json
//   rm -rf .jwt-rotation
//
// Rotating signs every user out, because sessions are validated against the
// signing key and the old one stops being trusted. That is the point of doing
// it after a key has been exposed. The output directory is gitignored, and
// deleting it afterwards is step four, not an optional extra.

import { generateKeyPairSync, createHash, createPublicKey } from "node:crypto";
import { writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, ".jwt-rotation");

// Refuse to clobber. Overwriting a private key that is already deployed means
// losing the only local copy of the key currently signing sessions, and the
// failure surfaces much later as every user being signed out.
if (existsSync(join(outDir, "jwt_private.txt"))) {
  console.error(
    `${outDir} already holds a keypair. Move or delete it first — refusing to overwrite.`,
  );
  process.exit(1);
}

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

// ⚠️ RAW PEM — REAL NEWLINES. The library signs with jose's importPKCS8,
// which parses the variable as a PEM document. A previous rotation stored
// the PEM with the newlines ESCAPED as literal "\\n" text; jose then died
// inside atob ("Invalid byte 92" — the backslash) on EVERY sign-in, guest
// and password alike, with only a masked "Server Error" visible. The raw
// PEM with real newlines is the only correct form. (convex env set handles
// multi-line values fine, including via --from-file.)
const pemForEnv = privateKey;

// Node exports an SPKI key as a JWK directly; no hand-rolled DER walking.
const { n, e } = createPublicKey(publicKey).export({ format: "jwk" });
if (!n || n.length < 300) throw new Error("modulus looks wrong — refusing to write");
if (e !== "AQAB") throw new Error("unexpected exponent — refusing to write");

const jwks = { keys: [{ kty: "RSA", n, e, alg: "RS256", use: "sig" }] };

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "jwt_private.txt"), pemForEnv, "utf8");
writeFileSync(join(outDir, "jwks.json"), JSON.stringify(jwks), "utf8");

// Public fingerprint only — safe to print, and enough to confirm afterwards
// that the deployment is serving THIS key.
console.log("new keypair written to .jwt-rotation/");
console.log("modulus length:", n.length, "chars");
console.log("public fingerprint:", createHash("sha256").update(n).digest("hex").slice(0, 16));
console.log("");
console.log("next:");
console.log("  npx convex env set JWT_PRIVATE_KEY --from-file .jwt-rotation/jwt_private.txt");
console.log("  npx convex env set JWKS --from-file .jwt-rotation/jwks.json");
console.log("  rm -rf .jwt-rotation");
