// Service-role Supabase client for running the sync scripts from a local
// machine. The key comes from a local .env (gitignored). Never ship it to
// Vercel, GitHub or the browser. The weekly sync doesn't need this: it runs
// inside Supabase (supabase/functions/calendar-import).
import 'dotenv/config';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export function adminClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (an sb_secret_… key) in a local .env.');
  }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
