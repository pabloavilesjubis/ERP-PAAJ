/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_DATA_ADAPTER?: 'local' | 'supabase';
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** Versión de este build (commit en Vercel); ver vite.config.ts. */
declare const __APP_VERSION__: string;
