/**
 * Returns Authorization header with the active Supabase access token (when signed in)
 * so server API routes can authenticate requests and enforce per-user rate limits.
 * Automatically refreshes expiring sessions before sending the request.
 */
import { getSupabaseClient } from '@/db/supabase';

export async function getAiRequestHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const client = getSupabaseClient();
    if (!client) return headers;
    const { data } = await client.auth.getSession();
    let session = data.session;
    const expiresAtMs = (session?.expires_at ?? 0) * 1000;
    if (!session || (expiresAtMs > 0 && expiresAtMs - Date.now() < 60_000)) {
      const refreshed = await client.auth.refreshSession();
      if (refreshed.data.session) session = refreshed.data.session;
    }
    const token = session?.access_token;
    if (token) headers['Authorization'] = `Bearer ${token}`;
  } catch {}
  return headers;
}
