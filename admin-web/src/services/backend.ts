import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { createApiClient } from "./api/client";

const env = import.meta.env;
const apiUrl: string = env.VITE_API_URL ?? "http://localhost:3000";
const supabaseUrl: string | undefined = env.VITE_SUPABASE_URL;
const supabaseAnonKey: string | undefined = env.VITE_SUPABASE_ANON_KEY;

function createSupabase(url: string, key: string): SupabaseClient {
  return createClient(url, key, {
    auth: {
      storage: window.sessionStorage,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
}

export const supabase = supabaseUrl && supabaseAnonKey ? createSupabase(supabaseUrl, supabaseAnonKey) : null;

export const api = createApiClient({
  baseUrl: apiUrl,
  getToken: supabase
    ? async () => (await supabase.auth.getSession()).data.session?.access_token ?? null
    : undefined,
});
