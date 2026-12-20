/**
 * MedRecord — Admin-Provisioned Multi-Device Auth & Session Layer.
 *
 * Accounts are created & managed exclusively by the system administrator in Supabase.
 * Public self-signup, client-side password changes, and passwordless bypasses are disabled.
 * On sign-in, tenant_id is locked to the server-signed Supabase user UUID (`auth.uid()`)
 * and a full cloud pull runs immediately so every device sees identical clinic data.
 */
import { getSupabaseClient } from '@/db/supabase';
import { DEFAULT_TENANT_ID } from '@/db/seedData';
import type { Tenant } from '@/types/schema';
import {
  type AuthSession,
  clearCachedSession,
  getCachedSession,
  safeGetTenant,
  safePutTenant,
  saveCachedSession,
} from './auth-session';

export * from './auth-session';

function isCloudUnreachableError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  const name = err instanceof Error ? err.name.toLowerCase() : '';
  return (
    name.includes('authretryablefetcherror') ||
    msg.includes('failed to fetch') ||
    msg.includes('fetch failed') ||
    msg.includes('networkerror') ||
    msg.includes('enotfound') ||
    msg.includes('timeout') ||
    msg.includes('503') ||
    msg.includes('540')
  );
}

/**
 * Signs in an admin-provisioned doctor via Supabase Auth and immediately pulls
 * all cloud records for that account across devices.
 */
export async function loginDoctor(email: string, password: string): Promise<AuthSession> {
  const client = getSupabaseClient();
  const trimmedEmail = email.trim().toLowerCase();

  if (!trimmedEmail || !password) {
    throw new Error('ইমেইল এবং পাসওয়ার্ড দিন।');
  }

  if (!client) {
    throw new Error('ক্লাউড সার্ভার (Supabase) কনফিগার করা নেই। অ্যাডমিনের সাথে যোগাযোগ করুন।');
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('নতুন লগইনের জন্য ইন্টারনেট সংযোগ প্রয়োজন। আগে লগইন করা থাকলে এই ব্রাউজারে সরাসরি ঢুকতে পারবেন।');
  }

  let authUser: { id: string; email?: string; user_metadata?: Record<string, unknown> } | null = null;
  try {
    const res = await client.auth.signInWithPassword({ email: trimmedEmail, password });
    if (res.error) {
      if (isCloudUnreachableError(res.error)) {
        throw new Error('CLOUD_UNREACHABLE: ক্লাউড সার্ভার (Supabase) বর্তমানে পাওয়া যাচ্ছে না।');
      }
      if (res.error.message.toLowerCase().includes('invalid login')) {
        throw new Error('ইমেইল বা পাসওয়ার্ড সঠিক নয়। পাসওয়ার্ড ভুলে গেলে অ্যাডমিনের সাথে যোগাযোগ করুন।');
      }
      throw new Error(res.error.message);
    }
    authUser = res.data.user;
  } catch (err) {
    if (isCloudUnreachableError(err)) {
      throw new Error('CLOUD_UNREACHABLE: ক্লাউড সার্ভার (Supabase) বর্তমানে পাওয়া যাচ্ছে না।');
    }
    throw err;
  }

  if (!authUser) throw new Error('লগইন ব্যর্থ হয়েছে: কোনো ইউজার পাওয়া যায়নি।');

  // Lock tenant_id strictly to the server-signed Supabase Auth UUID (matches RLS auth.uid())
  const tenantId = authUser.id;
  const meta = authUser.user_metadata || {};
  const metaDoctorName = (typeof meta.doctor_name === 'string' && meta.doctor_name) || `ডাঃ ${trimmedEmail.split('@')[0] || 'চিকিৎসক'}`;
  const metaClinicName = (typeof meta.clinic_name === 'string' && meta.clinic_name) || 'আমার চেম্বার';

  // Always check remote tenant profile first so changes on another device reflect immediately
  let tenant = await safeGetTenant(tenantId);
  const { data: remoteTenant } = await client
    .from('tenants')
    .select('*')
    .eq('id', tenantId)
    .maybeSingle();

  if (remoteTenant) {
    tenant = { ...(remoteTenant as Tenant), sync_status: 'synced' };
    await safePutTenant(tenant);
  } else if (!tenant) {
    const ts = new Date().toISOString();
    tenant = {
      id: tenantId,
      tenant_id: tenantId,
      clinic_name: metaClinicName,
      doctor_name: metaDoctorName,
      degrees: (typeof meta.degrees === 'string' && meta.degrees) || 'MBBS',
      specialty: (typeof meta.specialty === 'string' && meta.specialty) || 'General Physician',
      phone: '',
      address: '',
      subscription_plan: 'free',
      print_margin_top_mm: 12,
      print_margin_bottom_mm: 12,
      print_margin_left_mm: 14,
      print_margin_right_mm: 14,
      pad_font_size: 'standard',
      sync_status: 'pending',
      created_at: ts,
      updated_at: ts,
    };
    await safePutTenant(tenant);
    try {
      const { error: upsertErr } = await client.from('tenants').upsert({ ...tenant, sync_status: 'synced' });
      if (!upsertErr) await safePutTenant({ ...tenant, sync_status: 'synced' });
    } catch {}
  }

  const session: AuthSession = {
    userId: authUser.id,
    email: authUser.email || trimmedEmail,
    tenantId,
    doctorName: tenant?.doctor_name || metaDoctorName,
    clinicName: tenant?.clinic_name || metaClinicName,
    cachedAt: new Date().toISOString(),
  };

  saveCachedSession(session);

  // Pull ALL prior device records immediately in the background on every sign-in
  if (tenantId !== DEFAULT_TENANT_ID) {
    void import('./syncEngine').then(({ runSync }) => runSync({ fullPull: true }));
  }

  return session;
}

/**
 * Signs out the doctor and clears cached session metadata.
 */
export async function logoutDoctor(): Promise<void> {
  const cached = getCachedSession();
  const client = getSupabaseClient();
  if (client) {
    try {
      await client.auth.signOut();
    } catch {}
  }
  clearCachedSession();
  if (typeof window !== 'undefined' && cached?.tenantId) {
    localStorage.removeItem(`medrecord_last_sync_${cached.tenantId}`);
  }
}
