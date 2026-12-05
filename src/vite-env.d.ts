/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Sentry browser DSN (public ingest key). Unset = Sentry fully disabled. */
  readonly VITE_SENTRY_DSN?: string;
  /** Optional GTM container for online-store WhatsApp conversion events. */
  readonly VITE_GTM_ID?: string;
  /** Optional direct Google Ads tag, e.g. AW-123456789. */
  readonly VITE_GOOGLE_ADS_ID?: string;
  /** Conversion action label paired with VITE_GOOGLE_ADS_ID. */
  readonly VITE_GOOGLE_ADS_WHATSAPP_CONVERSION_LABEL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
