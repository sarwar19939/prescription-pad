/**
 * MedRecord — first-run seeding for the local Dexie database.
 * Populates a default doctor/tenant, the 30-item medicine catalog, and two
 * demo patients with past visits + prescriptions so the app is testable
 * immediately. Idempotent: running twice is a no-op.
 */
import {
  DEFAULT_TENANT_ID,
  MEDICINE_SEEDS,
  PATIENT_SEEDS,
  type EncounterSeed,
} from './seedData';
import { db } from './localDb';
import { generateUUID } from '@/lib/uuid';
import type {
  Encounter,
  MedicineCatalog,
  Patient,
  PrescriptionItem,
  Tenant,
} from '@/types/schema';

const DEFAULT_TENANT: Omit<Tenant, 'id' | 'created_at' | 'updated_at'> = {
  tenant_id: DEFAULT_TENANT_ID,
  sync_status: 'synced',
  clinic_name: 'বসিরবানিয়া চেম্বার',
  doctor_name: 'ডাঃ গোলাম সারোয়ার',
  degrees: 'MBBS, FCPS',
  specialty: 'জেনারেল ফিজিশিয়ান (General Physician)',
  phone: '01700-000000',
  address: 'বসিরবানিয়া, পার্বতীপুর, দিনাজপুর',
  subscription_plan: 'free',
  print_margin_top_mm: 12,
  print_margin_bottom_mm: 12,
  print_margin_left_mm: 14,
  print_margin_right_mm: 14,
};

function nowIso(): string {
  return new Date().toISOString();
}

interface SeedSummary {
  tenants: number;
  medicines: number;
  patients: number;
  encounters: number;
  prescription_items: number;
}

/**
 * Seeds the local database once. Returns per-table counts.
 * Safe to call on every app start: if the default tenant already exists
 * with seeded patients, nothing is written.
 */
export async function seedInitialData(): Promise<SeedSummary> {
  // If already seeded in this browser, never overwrite user settings or re-seed deleted patients
  if (typeof window !== 'undefined' && localStorage.getItem('medrecord_initial_seed_done') === 'true') {
    return snapshotCounts();
  }

  const existingTenant = await db.tenants.get(DEFAULT_TENANT_ID);
  const existingPatients = await db.patients
    .where('tenant_id')
    .equals(DEFAULT_TENANT_ID)
    .count();

  // If the default tenant already exists with old demo placeholder info, auto-migrate to Dr. Golam Sarowar
  if (existingTenant) {
    const isOldDemoTenant =
      existingTenant.doctor_name === 'Dr. A. Verma' ||
      existingTenant.doctor_name === 'Dr. Specialist Physician' ||
      existingTenant.doctor_name === 'Dr. Verma' ||
      existingTenant.address?.includes('Kolkata') ||
      existingTenant.address?.includes('Clay Road') ||
      existingTenant.clinic_name === 'MedRecord Demo Clinic' ||
      !existingTenant.doctor_name;

    if (isOldDemoTenant) {
      await db.tenants.update(DEFAULT_TENANT_ID, {
        doctor_name: 'ডাঃ গোলাম সারোয়ার',
        clinic_name: 'বসিরবানিয়া চেম্বার',
        address: 'বসিরবানিয়া, পার্বতীপুর, দিনাজপুর',
        phone: existingTenant.phone?.includes('+91') ? '01700-000000' : existingTenant.phone || '01700-000000',
        degrees: existingTenant.degrees || 'MBBS, FCPS',
        specialty: existingTenant.specialty || 'জেনারেল ফিজিশিয়ান (General Physician)',
        updated_at: new Date().toISOString(),
      });
    }

    // Auto-migrate legacy foreign medicine seeds ONLY within DEFAULT_TENANT_ID
    const legacyMeds = await db.medicine_catalog
      .where('tenant_id')
      .equals(DEFAULT_TENANT_ID)
      .filter((m) =>
        ['Micro Labs', 'Alkem', 'Cipla', 'USV', "Dr. Reddy's", 'Glenmark', 'Zydus', 'JB Chemicals', 'GSK', 'Alembic'].includes(m.manufacturer) ||
        ['Dolo', 'Crocin Advance', 'Pan-D', 'Omez', 'Amlong', 'Telma 40', 'Montair LC', 'Taxim-O', 'Azithral', 'Medimet', 'Volini Gel'].includes(m.brand_name)
      )
      .toArray();

    if (legacyMeds.length > 0) {
      await db.medicine_catalog.bulkDelete(legacyMeds.map((m) => m.id));
      const migrateTs = nowIso();
      const updatedCatalog: MedicineCatalog[] = MEDICINE_SEEDS.map((m) => ({
        ...m,
        id: generateUUID(),
        tenant_id: DEFAULT_TENANT_ID,
        created_at: migrateTs,
        updated_at: migrateTs,
        sync_status: 'synced',
      }));
      await db.medicine_catalog.bulkPut(updatedCatalog);
    }

    if (typeof window !== 'undefined') {
      localStorage.setItem('medrecord_initial_seed_done', 'true');
    }
    return snapshotCounts();
  }

  const ts = nowIso();

  const tenantRecord: Tenant = {
    ...DEFAULT_TENANT,
    id: DEFAULT_TENANT_ID,
    created_at: ts,
    updated_at: ts,
  };

  const medicines: MedicineCatalog[] = MEDICINE_SEEDS.map((m) => ({
    ...m,
    id: generateUUID(),
    tenant_id: DEFAULT_TENANT_ID,
    created_at: ts,
    updated_at: ts,
    sync_status: 'synced',
  }));

  const patients: Patient[] = [];
  const encounters: Encounter[] = [];
  const items: PrescriptionItem[] = [];

  for (const p of PATIENT_SEEDS) {
    let patient: Patient | undefined;
    const existingP = await db.patients
      .where('patient_code')
      .equals(p.patient_code)
      .and((x) => x.tenant_id === DEFAULT_TENANT_ID)
      .first();

    if (existingP) {
      patient = existingP;
    } else {
      patient = {
        ...p,
        id: generateUUID(),
        tenant_id: DEFAULT_TENANT_ID,
        created_at: ts,
        updated_at: ts,
        sync_status: 'synced',
      };
      patients.push(patient);
    }

    for (const e of p.encounters) {
      const existingE = await db.encounters
        .where('patient_id')
        .equals(patient.id)
        .and((x) => x.visit_date === e.visit_date)
        .first();
      let encounter: Encounter;
      if (existingE) {
        encounter = existingE;
      } else {
        encounter = buildEncounter(e, patient.id, ts);
        encounters.push(encounter);
      }
      for (const item of e.prescriptions) {
        const existingI = await db.prescription_items
          .where('encounter_id')
          .equals(encounter.id)
          .and((x) => x.brand_name === item.brand_name)
          .first();
        if (!existingI) {
          items.push(buildPrescription(item, encounter, patient.id, ts));
        }
      }
    }
  }

  await db.transaction('rw', db.tenants, db.medicine_catalog, db.patients, db.encounters, db.prescription_items, async () => {
    await db.tenants.put(tenantRecord);
    if (medicines.length) await db.medicine_catalog.bulkAdd(medicines);
    if (patients.length) await db.patients.bulkAdd(patients);
    if (encounters.length) await db.encounters.bulkAdd(encounters);
    if (items.length) await db.prescription_items.bulkAdd(items);
  });

  if (typeof window !== 'undefined') {
    localStorage.setItem('medrecord_initial_seed_done', 'true');
  }

  return snapshotCounts();
}

function buildEncounter(e: EncounterSeed, patientId: string, ts: string): Encounter {
  return {
    id: generateUUID(),
    tenant_id: DEFAULT_TENANT_ID,
    patient_id: patientId,
    visit_date: e.visit_date,
    chief_complaints: e.chief_complaints,
    vitals: e.vitals,
    clinical_findings: e.clinical_findings,
    diagnosis: e.diagnosis,
    advice: e.advice,
    follow_up_date: e.follow_up_date,
    ai_suggested_notes: null,
    created_at: ts,
    updated_at: ts,
    sync_status: 'synced',
  };
}

function buildPrescription(
  seed: EncounterSeed['prescriptions'][number],
  encounter: Encounter,
  patientId: string,
  ts: string,
): PrescriptionItem {
  return {
    ...seed,
    id: generateUUID(),
    tenant_id: DEFAULT_TENANT_ID,
    encounter_id: encounter.id,
    patient_id: patientId,
    created_at: ts,
    updated_at: ts,
    sync_status: 'synced',
  };
}

async function snapshotCounts(): Promise<SeedSummary> {
  const t = DEFAULT_TENANT_ID;
  return {
    tenants: await db.tenants.where('tenant_id').equals(t).count(),
    medicines: await db.medicine_catalog.where('tenant_id').equals(t).count(),
    patients: await db.patients.where('tenant_id').equals(t).count(),
    encounters: await db.encounters.where('tenant_id').equals(t).count(),
    prescription_items: await db.prescription_items.where('tenant_id').equals(t).count(),
  };
}
