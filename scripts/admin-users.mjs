/**
 * MedRecord — Server-Side Admin User Provisioning Script (NEVER run in browser).
 *
 * Usage (requires SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY in environment):
 *   node scripts/admin-users.mjs list
 *   node scripts/admin-users.mjs create <email> <password> "<doctor_name>" "<clinic_name>"
 *   node scripts/admin-users.mjs reset-password <email> <new_password>
 */
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !serviceKey) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
const [, , cmd, email, password, doctorName, clinicName] = process.argv;

if (cmd === 'list') {
  const { data, error } = await admin.auth.admin.listUsers({ perPage: 200 });
  if (error) { console.error(error.message); process.exit(1); }
  console.table(data.users.map((u) => ({ id: u.id, email: u.email, confirmed: Boolean(u.email_confirmed_at), last_sign_in: u.last_sign_in_at })));
} else if (cmd === 'create') {
  if (!email || !password) { console.error('Usage: create <email> <password> "<doctor_name>" "<clinic_name>"'); process.exit(1); }
  const { data, error } = await admin.auth.admin.createUser({
    email: email.trim().toLowerCase(),
    password,
    email_confirm: true,
    user_metadata: { doctor_name: doctorName || 'চিকিৎসক', clinic_name: clinicName || 'আমার চেম্বার' },
  });
  if (error) { console.error(error.message); process.exit(1); }
  const uid = data.user.id;
  await admin.from('tenants').upsert({
    id: uid,
    tenant_id: uid,
    doctor_name: doctorName || 'চিকিৎসক',
    clinic_name: clinicName || 'আমার চেম্বার',
    degrees: 'MBBS',
    specialty: 'General Physician',
    phone: '',
    address: '',
    subscription_plan: 'free',
    print_margin_top_mm: 12,
    print_margin_bottom_mm: 12,
    print_margin_left_mm: 14,
    print_margin_right_mm: 14,
    pad_font_size: 'standard',
    sync_status: 'synced',
  });
  console.log('Created & auto-confirmed:', { id: uid, email: data.user.email });
} else if (cmd === 'reset-password') {
  if (!email || !password) { console.error('Usage: reset-password <email> <new_password>'); process.exit(1); }
  const { data: list, error: listErr } = await admin.auth.admin.listUsers({ perPage: 200 });
  if (listErr) { console.error(listErr.message); process.exit(1); }
  const user = list.users.find((u) => (u.email || '').toLowerCase() === email.trim().toLowerCase());
  if (!user) { console.error('User not found:', email); process.exit(1); }
  const { error } = await admin.auth.admin.updateUserById(user.id, { password, email_confirm: true });
  if (error) { console.error(error.message); process.exit(1); }
  console.log('Password reset & confirmed for:', user.email);
} else {
  console.log('Commands: list | create <email> <password> "<doctor>" "<clinic>" | reset-password <email> <new_password>');
}
