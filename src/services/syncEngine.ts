/**
 * MedRecord — Bidirectional Offline-to-Cloud Sync Engine.
 *
 * Synchronizes local Dexie.js (IndexedDB) with Supabase (PostgreSQL).
 * - Push: drains pending local records to Supabase using upsert.
 * - Pull: downloads remote changes since last_sync_timestamp with conflict resolution.
 * - Normalizes remote timestamps & arrays so Postgres timestamptz never breaks local date keys.
 */
import { db } from '@/db/localDb';
import { getSupabaseClient } from '@/db/supabase';
import { getCurrentTenantId } from './auth';
import type {
  Encounter,
  InvestigationReport,
  Patient,
  PrescriptionItem,
  PrescriptionTemplate,
  Tenant,
} from '@/types/schema';
import {
  FIVE_MINUTES_MS,
  getLastSyncTimestamp,
  normalizeRemoteEncounter,
  normalizeRemotePatient,
  normalizeRemoteReport,
  normalizeRemoteRxItem,
  setLastSyncTimestamp,
  type SyncResult,
} from './syncTypes';

export * from './syncTypes';

let isSyncRunning = false;
let syncIntervalId: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<(result: SyncResult | { syncing: boolean }) => void>();

export function subscribeSyncState(fn: (state: SyncResult | { syncing: boolean }) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify(data: SyncResult | { syncing: boolean }) {
  listeners.forEach((l) => l(data));
}

async function mergeRemoteRecords<T extends { id: string; updated_at?: string; sync_status?: string }>(
  table: any,
  remoteRecords: T[],
  justPushedIds: Set<string>,
  normalize?: (r: T) => T,
): Promise<number> {
  if (!remoteRecords || remoteRecords.length === 0) return 0;

  const ids = remoteRecords.map((r) => r.id);
  const localExisting = await table.where('id').anyOf(ids).toArray();
  const localMap = new Map<string, T>(localExisting.map((l: T) => [l.id, l]));

  const toPut: T[] = [];
  for (const raw of remoteRecords) {
    if (justPushedIds.has(raw.id)) continue;

    const remote = normalize ? normalize(raw) : { ...raw, sync_status: 'synced' as const };
    const local = localMap.get(remote.id);
    if (local && local.sync_status === 'pending') {
      const localTime = local.updated_at ? new Date(local.updated_at).getTime() : 0;
      const remoteTime = remote.updated_at ? new Date(remote.updated_at).getTime() : 0;
      if (localTime >= remoteTime) continue;
    }
    toPut.push(remote);
  }

  if (toPut.length > 0) {
    await table.bulkPut(toPut);
  }
  return toPut.length;
}

/** Runs a full bidirectional sync cycle. */
export async function runSync(options?: { force?: boolean }): Promise<SyncResult> {
  if (isSyncRunning) {
    return {
      success: false,
      pushedCount: 0,
      pulledCount: 0,
      errors: ['Sync is already in progress.'],
      timestamp: new Date().toISOString(),
    };
  }

  const client = getSupabaseClient();
  if (!client || (!navigator.onLine && !options?.force)) {
    return {
      success: false,
      pushedCount: 0,
      pulledCount: 0,
      errors: ['Offline or Supabase client not configured.'],
      timestamp: new Date().toISOString(),
    };
  }

  isSyncRunning = true;
  notify({ syncing: true });

  const tenantId = getCurrentTenantId();
  const errors: string[] = [];
  let pushedCount = 0;
  let pulledCount = 0;
  const syncStartTime = new Date().toISOString();
  const justPushedIds = new Set<string>();

  try {
    // 1. PUSH PHASE: local 'pending' -> cloud (tenant-isolated)
    const [pendingTenants, pendingPatients, pendingEncounters, pendingRxItems, pendingReports, pendingTemplates] =
      await Promise.all([
        db.tenants.where('id').equals(tenantId).and((t) => t.sync_status === 'pending').toArray(),
        db.patients.where('tenant_id').equals(tenantId).and((p) => p.sync_status === 'pending').toArray(),
        db.encounters.where('tenant_id').equals(tenantId).and((e) => e.sync_status === 'pending').toArray(),
        db.prescription_items.where('tenant_id').equals(tenantId).and((i) => i.sync_status === 'pending').toArray(),
        db.investigation_reports.where('tenant_id').equals(tenantId).and((r) => r.sync_status === 'pending').toArray(),
        db.prescription_templates.where('tenant_id').equals(tenantId).and((t) => t.sync_status === 'pending').toArray(),
      ]);

    const pushTable = async <T extends { id: string }>(
      name: string,
      rows: T[],
      dexieTable: any,
      sanitize?: (r: T) => Record<string, unknown>,
    ) => {
      if (rows.length === 0) return;
      const payload = rows.map((r) => ({ ...(sanitize ? sanitize(r) : r), sync_status: 'synced' }));
      const { error } = await client.from(name).upsert(payload);
      if (error) {
        errors.push(`${name} push error: ${error.message}`);
      } else {
        const ids = rows.map((r) => r.id);
        ids.forEach((id) => justPushedIds.add(id));
        await dexieTable.where('id').anyOf(ids).modify({ sync_status: 'synced' });
        pushedCount += rows.length;
      }
    };

    await pushTable('tenants', pendingTenants, db.tenants);
    await pushTable('patients', pendingPatients, db.patients);
    await pushTable('encounters', pendingEncounters, db.encounters);
    await pushTable('prescription_items', pendingRxItems, db.prescription_items);
    await pushTable('investigation_reports', pendingReports, db.investigation_reports, (r) => {
      const { local_file_blob: _blob, ...rest } = r;
      return rest;
    });
    await pushTable('prescription_templates', pendingTemplates, db.prescription_templates);

    // 2. PULL PHASE: cloud records updated > last_sync -> local Dexie
    const lastSync = getLastSyncTimestamp(tenantId);

    const { data: remoteTenant, error: errTenant } = await client
      .from('tenants')
      .select('*')
      .eq('id', tenantId)
      .gt('updated_at', lastSync)
      .maybeSingle();

    if (errTenant) errors.push(`Tenant pull error: ${errTenant.message}`);
    else if (remoteTenant && !justPushedIds.has((remoteTenant as Tenant).id)) {
      await db.tenants.put({ ...(remoteTenant as Tenant), sync_status: 'synced' as const });
      pulledCount += 1;
    }

    const pullTable = async <T extends { id: string; updated_at?: string; sync_status?: string }>(
      name: string,
      dexieTable: any,
      normalize?: (r: T) => T,
    ) => {
      const { data, error } = await client
        .from(name)
        .select('*')
        .eq('tenant_id', tenantId)
        .gt('updated_at', lastSync);
      if (error) errors.push(`${name} pull error: ${error.message}`);
      else if (data) pulledCount += await mergeRemoteRecords(dexieTable, data as T[], justPushedIds, normalize);
    };

    await pullTable<Patient>('patients', db.patients, normalizeRemotePatient);
    await pullTable<Encounter>('encounters', db.encounters, normalizeRemoteEncounter);
    await pullTable<PrescriptionItem>('prescription_items', db.prescription_items, normalizeRemoteRxItem);
    await pullTable<InvestigationReport>('investigation_reports', db.investigation_reports, normalizeRemoteReport);
    await pullTable<PrescriptionTemplate>('prescription_templates', db.prescription_templates);

    setLastSyncTimestamp(tenantId, syncStartTime);
  } catch (e) {
    errors.push(e instanceof Error ? e.message : String(e));
  } finally {
    isSyncRunning = false;
    const finalResult: SyncResult = {
      success: errors.length === 0,
      pushedCount,
      pulledCount,
      errors,
      timestamp: syncStartTime,
    };
    notify(finalResult);
    return finalResult;
  }
}

/** Initializes automatic background synchronization. */
export function startSyncScheduler(): () => void {
  if (typeof window === 'undefined') return () => {};

  const handleOnline = () => {
    void runSync();
  };

  window.addEventListener('online', handleOnline);

  if (!syncIntervalId) {
    syncIntervalId = setInterval(() => {
      if (navigator.onLine) void runSync();
    }, FIVE_MINUTES_MS);
  }

  if (navigator.onLine) {
    void runSync();
  }

  return () => {
    window.removeEventListener('online', handleOnline);
    if (syncIntervalId) {
      clearInterval(syncIntervalId);
      syncIntervalId = null;
    }
  };
}
