/**
 * MedRecord — Sync Engine Types, Constants & Record Normalizers
 */
import { toDateKey } from '@/lib/dateUtils';
import type {
  Encounter,
  InvestigationReport,
  Patient,
  PrescriptionItem,
} from '@/types/schema';

export interface SyncResult {
  success: boolean;
  pushedCount: number;
  pulledCount: number;
  errors: string[];
  timestamp: string;
}

export const SYNC_TIMESTAMP_PREFIX = 'medrecord_last_sync_';
export const FIVE_MINUTES_MS = 5 * 60 * 1000;

export function getLastSyncTimestamp(tenantId: string): string {
  if (typeof window === 'undefined') return new Date(0).toISOString();
  return localStorage.getItem(`${SYNC_TIMESTAMP_PREFIX}${tenantId}`) || new Date(0).toISOString();
}

export function setLastSyncTimestamp(tenantId: string, ts: string): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(`${SYNC_TIMESTAMP_PREFIX}${tenantId}`, ts);
}

export function normalizeRemotePatient(p: Patient): Patient {
  return {
    ...p,
    chronic_conditions: Array.isArray(p.chronic_conditions) ? p.chronic_conditions : [],
    allergies: Array.isArray(p.allergies) ? p.allergies : [],
    drug_history: Array.isArray(p.drug_history) ? p.drug_history : [],
    medical_surgical_history: p.medical_surgical_history || '',
    sync_status: 'synced',
  };
}

export function normalizeRemoteEncounter(e: Encounter): Encounter {
  const normalizedDate = toDateKey(e.visit_date) || e.visit_date;
  const normalizedFollowUp = e.follow_up_date ? (toDateKey(e.follow_up_date) || e.follow_up_date) : null;
  return {
    ...e,
    visit_date: normalizedDate,
    follow_up_date: normalizedFollowUp,
    chief_complaints: Array.isArray(e.chief_complaints) ? e.chief_complaints : [],
    diagnosis: Array.isArray(e.diagnosis) ? e.diagnosis : [],
    advice: Array.isArray(e.advice) ? e.advice : [],
    drug_history: Array.isArray(e.drug_history) ? e.drug_history : [],
    vitals: e.vitals || { bp: '', pulse: '', temp: '', weight: '', spo2: '' },
    clinical_findings: e.clinical_findings || '',
    sync_status: 'synced',
  };
}

export function normalizeRemoteRxItem(r: PrescriptionItem): PrescriptionItem {
  return {
    ...r,
    special_instructions: r.special_instructions || '',
    tapering_steps: Array.isArray(r.tapering_steps) ? r.tapering_steps : [],
    sync_status: 'synced',
  };
}

export function normalizeRemoteReport(r: InvestigationReport): InvestigationReport {
  return {
    ...r,
    extracted_metrics: r.extracted_metrics || {},
    abnormality_flags: Array.isArray(r.abnormality_flags) ? r.abnormality_flags : [],
    sync_status: 'synced',
  };
}
