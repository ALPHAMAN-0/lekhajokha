import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY

/**
 * False when the app was built without cloud settings. The khata then lives on
 * the device only: no login, no sync, backup by file.
 */
export const cloudEnabled = Boolean(url && key)

/**
 * Only the publishable key is ever used here. It is meant to be public; what a
 * logged-in person can reach is decided by Row Level Security in the database.
 */
export const supabase: SupabaseClient | null =
  url && key
    ? createClient(url, key, {
        // PKCE: a login can only be finished by the browser that started it. With the default
        // flow, a crafted link carrying someone else's tokens would quietly log the visitor
        // into that other account, and they would then type their khata into it.
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
      })
    : null

/** Removes the saved login from this device even when the server cannot be reached. */
export function forgetSavedSession(): void {
  try {
    for (const name of Object.keys(localStorage)) {
      if (name.startsWith('sb-') && name.includes('-auth-token')) localStorage.removeItem(name)
    }
  } catch {
    // Storage is not available; there is nothing saved to remove.
  }
}
