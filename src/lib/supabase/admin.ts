import { createClient } from '@supabase/supabase-js';

// Service role client: ALWAYS runs on the server side. Never exposed to browser.
export function createAdminClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables.');
  }

  // SUPABASE_SCHEMA permite usar um schema próprio (ex.: rckt_gala) no mesmo projeto do Baile.
  // Lembre de expor esse schema em Project Settings > Data API > Exposed schemas.
  const schema = process.env.SUPABASE_SCHEMA?.trim() || 'public';

  return createClient(supabaseUrl, serviceRoleKey, {
    db: { schema },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
