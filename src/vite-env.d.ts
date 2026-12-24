/// <reference types="vite/client" />

declare const __APP_VERSION__: string

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string
  readonly VITE_SUPABASE_ANON_KEY?: string
  /** Public address of the website, used in emails sent from the Android app. */
  readonly VITE_PUBLIC_WEB_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
