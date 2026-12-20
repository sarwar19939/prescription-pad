/**
 * "Copy Rx to Today" — clones a past encounter's prescription items into the
 * patient's active draft encounter for today. Offline-first: everything is
 * local Dexie writes with freshly generated UUIDs and sync_status 'pending'.
 */
import { format } from 'date-fns';

import { db } from '@/db/localDb';
import { toDateKey } from '@/lib/dateUtils';
import { generateUUID } from '@/lib/uuid';
import type { Encounter, Patient, PrescriptionItem } from '@/types/schema';

export function todayKey(): string {
  return format(new Date(), 'yyyy-MM-dd');
}

export async function findTodayEncounter(patientId: string): Promise<Encounter | undefined> {
  const today = todayKey();
  const all = await db.encounters
    .where('patient_id')
    .equals(patientId)
    .toArray();
  const todays = all.filter((e) => toDateKey(e.visit_date) === today);
  if (todays.length === 0) return undefined;
  todays.sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));
  return (
    todays.find(
      (e) =>
        (e.chief_complaints?.length || 0) > 0 ||
        (e.diagnosis?.length || 0) > 0 ||
        (e.advice?.length || 0) > 0 ||
        Boolean(e.clinical_findings?.trim()),
    ) ?? todays[0]
  );
}

export function buildDraftEncounter(patient: Patient): Encounter {
  const ts = new Date().toISOString();
  const today = todayKey();
  return {
    id: generateUUID(),
    tenant_id: patient.tenant_id,
    patient_id: patient.id,
    visit_date: today,
    chief_complaints: [],
    vitals: { bp: '', pulse: '', temp: '', weight: '', spo2: '' },
    clinical_findings: '',
    diagnosis: [],
    advice: [],
    follow_up_date: null,
    ai_suggested_notes: null,
    created_at: ts,
    updated_at: ts,
    sync_status: 'pending',
  };
}

const pendingDrafts = new Map<string, Promise<Encounter>>();

export async function ensureTodayEncounter(patient: Patient): Promise<Encounter> {
  const inflight = pendingDrafts.get(patient.id);
  if (inflight) return inflight;

  const task = (async () => {
    const existing = await findTodayEncounter(patient.id);
    if (existing) return existing;
    const draft = buildDraftEncounter(patient);
    await db.encounters.put(draft);
    return draft;
  })();

  pendingDrafts.set(patient.id, task);
  try {
    return await task;
  } finally {
    if (pendingDrafts.get(patient.id) === task) {
      pendingDrafts.delete(patient.id);
    }
  }
}

export interface CopyRxResult {
  todayEncounter: Encounter;
  copied: number;
  sourceEncounter: Encounter | undefined;
}

/**
 * Copies every PrescriptionItem from `sourceEncounterId` into today's draft
 * encounter for the same patient. Items already present today (same
 * brand + strength + form) are skipped to avoid duplicate rows.
 */
export async function copyRxToToday(
  patient: Patient,
  sourceEncounterId: string,
): Promise<CopyRxResult | null> {
  const source = await db.encounters.get(sourceEncounterId);
  if (!source || source.patient_id !== patient.id || source.tenant_id !== patient.tenant_id) return null;

  const todayEncounter = await ensureTodayEncounter(patient);
  const sourceItems = await db.prescription_items
    .where('encounter_id')
    .equals(sourceEncounterId)
    .toArray();
  const currentItems = await db.prescription_items
    .where('encounter_id')
    .equals(todayEncounter.id)
    .toArray();

  const keyOf = (i: PrescriptionItem) => `${i.brand_name}|${i.strength}|${i.dosage_form}`;
  const present = new Set(currentItems.map(keyOf));

  const clones: PrescriptionItem[] = [];
  for (const item of sourceItems) {
    if (present.has(keyOf(item))) continue;
    const ts = new Date().toISOString();
    clones.push({
      ...item,
      id: generateUUID(),
      encounter_id: todayEncounter.id,
      created_at: ts,
      updated_at: ts,
      sync_status: 'pending',
    });
    present.add(keyOf(item));
  }
  if (clones.length) await db.prescription_items.bulkPut(clones);
  return { todayEncounter, copied: clones.length, sourceEncounter: source };
}
