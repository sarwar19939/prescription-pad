/**
 * MedRecord — Offline-First Database Backup & Disaster Recovery.
 *
 * - Includes ALL 7 tables (including prescription_templates).
 * - Strips plaintext cloud AI API keys on export & prevents plan escalation on restore.
 * - Strictly tenant-scoped; marks restored records `sync_status: 'pending'` so they sync cleanly.
 */
import { format } from 'date-fns';
import { db, TABLE_NAMES } from '@/db/localDb';
import { getCurrentTenantId } from './auth';
import type {
  Encounter,
  InvestigationReport,
  MedicineCatalog,
  Patient,
  PrescriptionItem,
  PrescriptionTemplate,
  Tenant,
} from '@/types/schema';

export interface DatabaseBackupPayload {
  version: number;
  appName: 'MedRecord';
  exportDate: string;
  tenantId: string;
  summary: {
    tenants: number;
    patients: number;
    encounters: number;
    prescription_items: number;
    investigation_reports: number;
    medicine_catalog: number;
    prescription_templates: number;
  };
  data: {
    tenants: Array<Omit<Tenant, 'ai_api_key' | 'nvidia_api_key'>>;
    patients: Patient[];
    encounters: Encounter[];
    prescription_items: PrescriptionItem[];
    investigation_reports: Array<Omit<InvestigationReport, 'local_file_blob'>>;
    medicine_catalog: MedicineCatalog[];
    prescription_templates: PrescriptionTemplate[];
  };
}

export interface RestoreResult {
  success: boolean;
  restoredCounts: Record<string, number>;
  error?: string;
}

export async function exportDatabaseBackup(): Promise<string> {
  const tenantId = getCurrentTenantId();
  const dateStr = format(new Date(), 'yyyy-MM-dd');
  const filename = `clinic-backup-${dateStr}.json`;

  const [tenantsRaw, patients, encounters, prescription_items, reportsRaw, medicine_catalog, prescription_templates] =
    await Promise.all([
      db.tenants.where('id').equals(tenantId).toArray(),
      db.patients.where('tenant_id').equals(tenantId).toArray(),
      db.encounters.where('tenant_id').equals(tenantId).toArray(),
      db.prescription_items.where('tenant_id').equals(tenantId).toArray(),
      db.investigation_reports.where('tenant_id').equals(tenantId).toArray(),
      db.medicine_catalog.where('tenant_id').equals(tenantId).toArray(),
      db.prescription_templates.where('tenant_id').equals(tenantId).toArray(),
    ]);

  // Never export plaintext cloud API keys into portable JSON backups
  const tenants = tenantsRaw.map((t) => {
    const clean = { ...t };
    delete clean.ai_api_key;
    delete clean.nvidia_api_key;
    return clean;
  });

  const investigation_reports = reportsRaw.map((r) => {
    const clean = { ...r };
    delete clean.local_file_blob;
    return clean;
  });

  const payload: DatabaseBackupPayload = {
    version: 2,
    appName: 'MedRecord',
    exportDate: new Date().toISOString(),
    tenantId,
    summary: {
      tenants: tenants.length,
      patients: patients.length,
      encounters: encounters.length,
      prescription_items: prescription_items.length,
      investigation_reports: investigation_reports.length,
      medicine_catalog: medicine_catalog.length,
      prescription_templates: prescription_templates.length,
    },
    data: {
      tenants,
      patients,
      encounters,
      prescription_items,
      investigation_reports,
      medicine_catalog,
      prescription_templates,
    },
  };

  const jsonBlob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(jsonBlob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
  return filename;
}

export async function restoreDatabaseFromJSON(jsonText: string): Promise<RestoreResult> {
  const currentTenantId = getCurrentTenantId();
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { success: false, restoredCounts: {}, error: 'Invalid JSON file: file content could not be parsed.' };
  }

  const body = parsed as Partial<DatabaseBackupPayload>;
  if (!body || body.appName !== 'MedRecord' || !body.data || typeof body.data !== 'object') {
    return { success: false, restoredCounts: {}, error: 'Invalid backup file: missing MedRecord schema signature.' };
  }

  if (body.tenantId && body.tenantId !== currentTenantId) {
    return {
      success: false,
      restoredCounts: {},
      error: 'এই ব্যাকআপ ফাইলটি অন্য একটি ক্লিনিক অ্যাকাউন্টের। ক্রস-অ্যাকাউন্ট ডাটা ওভাররাইট প্রতিরোধে রিস্টোর বাতিল করা হয়েছে।',
    };
  }

  const { data } = body;
  const restoredCounts: Record<string, number> = {};
  const ts = new Date().toISOString();

  const scopeRows = <T extends { id?: string }>(rows: T[] | undefined): Array<T & { tenant_id: string; updated_at: string; sync_status: 'pending' }> =>
    Array.isArray(rows)
      ? rows
          .filter((r) => r && typeof r.id === 'string' && r.id.length > 0)
          .map((r) => ({ ...r, tenant_id: currentTenantId, updated_at: ts, sync_status: 'pending' as const }))
      : [];

  try {
    await db.transaction('rw', TABLE_NAMES.map((t) => db[t]), async () => {
      if (Array.isArray(data.tenants) && data.tenants.length > 0) {
        const existing = await db.tenants.get(currentTenantId);
        const incoming = data.tenants[0] as Tenant;
        await db.tenants.put({
          ...incoming,
          id: currentTenantId,
          tenant_id: currentTenantId,
          subscription_plan: existing?.subscription_plan || 'free',
          ai_api_key: existing?.ai_api_key,
          nvidia_api_key: existing?.nvidia_api_key,
          updated_at: ts,
          sync_status: 'pending',
        });
        restoredCounts.tenants = 1;
      }

      const patients = scopeRows(data.patients);
      if (patients.length > 0) { await db.patients.bulkPut(patients as Patient[]); restoredCounts.patients = patients.length; }

      const encounters = scopeRows(data.encounters);
      if (encounters.length > 0) { await db.encounters.bulkPut(encounters as Encounter[]); restoredCounts.encounters = encounters.length; }

      const rx = scopeRows(data.prescription_items);
      if (rx.length > 0) { await db.prescription_items.bulkPut(rx as PrescriptionItem[]); restoredCounts.prescription_items = rx.length; }

      const reports = scopeRows(data.investigation_reports);
      if (reports.length > 0) { await db.investigation_reports.bulkPut(reports as InvestigationReport[]); restoredCounts.investigation_reports = reports.length; }

      const meds = scopeRows(data.medicine_catalog);
      if (meds.length > 0) { await db.medicine_catalog.bulkPut(meds as MedicineCatalog[]); restoredCounts.medicine_catalog = meds.length; }

      const templates = scopeRows(data.prescription_templates);
      if (templates.length > 0) { await db.prescription_templates.bulkPut(templates as PrescriptionTemplate[]); restoredCounts.prescription_templates = templates.length; }
    });

    return { success: true, restoredCounts };
  } catch (err) {
    return { success: false, restoredCounts, error: err instanceof Error ? err.message : String(err) };
  }
}
