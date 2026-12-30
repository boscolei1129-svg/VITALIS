import { createClient } from '@supabase/supabase-js';
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
// Refuse legacy service_role JWTs and sb_secret keys. No local token persistence.
const permitted = typeof url === 'string' && /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url)
  && typeof key === 'string' && /^sb_publishable_[A-Za-z0-9_-]+$/.test(key);
export const backend = permitted ? createClient(url, key, {
 auth:{persistSession:false,autoRefreshToken:true,detectSessionInUrl:false}
}) : null;
