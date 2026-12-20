/**
 * Server-side auth, rate-limit, and safe JSON parsing helpers for /api/ai/clinical-copilot.
 */
import { NextResponse } from 'next/server';

const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 25;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export const DEPRECATED_GEMINI_MODELS = new Set(['gemini-2.5-flash', 'gemini-2.5-flash-lite']);

export function safeParseAiJson(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim()) as Record<string, unknown>;
    } catch {}
  }
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {}
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first !== -1 && last > first) {
    return JSON.parse(trimmed.slice(first, last + 1)) as Record<string, unknown>;
  }
  throw new Error('AI response did not contain valid JSON');
}

export async function requireAuthenticatedCaller(req: Request): Promise<{ ok: true; key: string } | { ok: false; response: NextResponse }> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const authHeader = req.headers.get('authorization') || '';

  if (supabaseUrl && supabaseAnon) {
    if (!authHeader.startsWith('Bearer ')) {
      return {
        ok: false,
        response: NextResponse.json({ error: 'Authentication required. Please sign in.' }, { status: 401 }),
      };
    }
    const token = authHeader.slice(7).trim();
    if (!token) {
      return {
        ok: false,
        response: NextResponse.json({ error: 'Invalid session token.' }, { status: 401 }),
      };
    }
    try {
      const verify = await fetch(`${supabaseUrl}/auth/v1/user`, {
        headers: { Authorization: `Bearer ${token}`, apikey: supabaseAnon },
      });
      if (!verify.ok) {
        return {
          ok: false,
          response: NextResponse.json({ error: 'Session expired. Please sign in again.' }, { status: 401 }),
        };
      }
      const user = (await verify.json()) as { id?: string };
      return { ok: true, key: user.id || token.slice(-16) };
    } catch {
      return {
        ok: false,
        response: NextResponse.json({ error: 'Authentication verification failed.' }, { status: 401 }),
      };
    }
  }

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  return { ok: true, key: ip };
}

export function checkRateLimit(callerKey: string): NextResponse | null {
  const now = Date.now();
  const entry = rateBuckets.get(callerKey);
  if (!entry || now > entry.resetAt) {
    rateBuckets.set(callerKey, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return null;
  }
  if (entry.count >= RATE_LIMIT_MAX) {
    return NextResponse.json({ error: 'Too many AI requests. Please wait a minute.' }, { status: 429 });
  }
  entry.count += 1;
  return null;
}
