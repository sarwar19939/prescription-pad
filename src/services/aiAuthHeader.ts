/**
 * Returns Authorization header with the active Supabase access token (when signed in)
 * so server API routes can authenticate requests and enforce per-user rate limits.
 */
import { getSupabaseClient } from '@/db/supabase';

export async function getAiRequestHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const client = getSupabaseClient();
    if (!client) return headers;
    const { data } = await client.auth.getSession();
    const token = data.session?.access_token;
    if (token) headers['Authorization'] = `Bearer ${token}`;
  } catch {}
  return headers;
}
