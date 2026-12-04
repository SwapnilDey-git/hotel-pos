import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL ?? '';
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '';

/** Null when the site was built without its Supabase settings; the app then says so. */
export const supabase: SupabaseClient | null = url && key ? createClient(url, key) : null;
