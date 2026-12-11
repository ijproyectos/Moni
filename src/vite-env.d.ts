/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string
  /** Moni's public WhatsApp number (digits, country code, no "+"). Empty/absent: the WhatsApp row shows "Próximamente". */
  readonly VITE_WHATSAPP_NUMBER?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

/** App version from package.json (plus short commit when known), injected by Vite `define`. */
declare const __APP_VERSION__: string
