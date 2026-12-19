/**
 * Applies structured Ambient Audio Scribe output into the active Encounter,
 * Patient record, Investigation Reports, and Prescription Items in Dexie (offline-first).
 * Returns counts summary + an atomic 1-click undo() function.
 */
import { db } from '@/db/localDb';
import { cleanBrandName, normalizeDosageForm } from '@/lib/prescriptionFormatters';
import { generateUUID } from '@/lib/uuid';
import {
  detectInjectionRoute,
  detectMedicineCategory,
  getCategoryDosageProfile,
  isInsulinMedication,
} from './medicineRouteService';
import { searchMedicinesRanked } from './medicineSearchService';
import type {
  Encounter,
  InvestigationReport,
  Patient,
  PrescriptionItem,
  Vitals,
} from '@/types/schema';
import type { ScribeApplySummary, ScribeExtractionResult } from './aiAudioScribeTypes';

function mergeUniqueStrings(existing: string[] | undefined, incoming: string[] | undefined): string[] {
  const base = Array.isArray(existing) ? existing : [];
  const next = Array.isArray(incoming) ? incoming.map((s) => s.trim()).filter(Boolean) : [];
  const seen = new Set(base.map((s) => s.toLowerCase()));
  const merged = [...base];
  for (const item of next) {
    if (!seen.has(item.toLowerCase())) {
      merged.push(item);
      seen.add(item.toLowerCase());
    }
  }
  return merged;
}

export async function applyScribeToEncounter(
  encounterId: string,
  patientId: string,
  data: ScribeExtractionResult,
): Promise<{ summary: ScribeApplySummary; undo: () => Promise<void> }> {
  const [freshEncounter, freshPatient, existingReports, existingItems] = await Promise.all([
    db.encounters.get(encounterId),
    db.patients.get(patientId),
    db.investigation_reports.where('patient_id').equals(patientId).toArray(),
    db.prescription_items.where('encounter_id').equals(encounterId).toArray(),
  ]);

  if (!freshEncounter || !freshPatient) {
    throw new Error('Active encounter or patient record not found.');
  }

  // Snapshot for 1-click Undo
  const prevEncounter = { ...freshEncounter };
  const prevPatient = { ...freshPatient };
  const insertedReportIds: string[] = [];
  const insertedRxIds: string[] = [];

  const ts = new Date().toISOString();

  // 1. Chief Complaints
  const mergedComplaints = mergeUniqueStrings(freshEncounter.chief_complaints, data.chief_complaints);
  const complaintsAdded = mergedComplaints.length - (freshEncounter.chief_complaints?.length || 0);

  // 2. Vitals (including FBS / RBS blood sugar from vitals_mentioned or investigations_mentioned)
  const prevVitals = freshEncounter.vitals || { bp: '', pulse: '', temp: '', weight: '', spo2: '', fbs: '', rbs: '' };
  const vIn = data.vitals_mentioned || {};
  let extractedFbs = (vIn.fbs || '').trim();
  let extractedRbs = (vIn.rbs || '').trim();
  for (const inv of data.investigations_mentioned || []) {
    const nm = (inv.test_name || '').toLowerCase();
    const firstMetric = Object.values(inv.extracted_metrics || {})[0] || inv.result_summary || '';
    const numMatch = String(firstMetric).match(/\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?\s*(?:mmol\/l|mg\/dl)?/i);
    if (!extractedFbs && /\b(fbs|fbg|fasting blood (sugar|glucose))\b/i.test(nm) && numMatch) {
      extractedFbs = /mmol|mg/i.test(numMatch[0]) ? numMatch[0].trim() : `${numMatch[0].trim()} mmol/L`;
    } else if (!extractedRbs && /\b(rbs|rbg|random blood (sugar|glucose)|blood (sugar|glucose))\b/i.test(nm) && numMatch) {
      extractedRbs = /mmol|mg/i.test(numMatch[0]) ? numMatch[0].trim() : `${numMatch[0].trim()} mmol/L`;
    }
  }
  const updatedVitals: Vitals = {
    bp: vIn.bp || prevVitals.bp || '',
    pulse: vIn.pulse || prevVitals.pulse || '',
    temp: vIn.temp || prevVitals.temp || '',
    weight: vIn.weight || prevVitals.weight || '',
    spo2: vIn.spo2 || prevVitals.spo2 || '',
    fbs: extractedFbs || prevVitals.fbs || '',
    rbs: extractedRbs || prevVitals.rbs || '',
  };
  let vitalsUpdated = 0;
  (['bp', 'pulse', 'temp', 'weight', 'spo2', 'fbs', 'rbs'] as Array<keyof Vitals>).forEach((k) => {
    if (updatedVitals[k] && updatedVitals[k] !== prevVitals[k]) vitalsUpdated++;
  });

  // 3. Drug History (Encounter + Patient)
  const mergedDrugHistory = mergeUniqueStrings(
    freshEncounter.drug_history || freshPatient.drug_history,
    data.drug_history,
  );
  const drugHistoryAdded =
    mergedDrugHistory.length - ((freshEncounter.drug_history || freshPatient.drug_history)?.length || 0);

  // 4. Chronic Conditions, Allergies & History Notes (Patient)
  const mergedChronic = mergeUniqueStrings(freshPatient.chronic_conditions, data.chronic_conditions);
  const mergedAllergies = mergeUniqueStrings(freshPatient.allergies, data.allergies);
  const newHistoryText = (data.history_notes || []).map((n) => n.trim()).filter(Boolean).join('; ');
  const existingSurgical = freshPatient.medical_surgical_history || '';
  const updatedSurgicalHistory =
    newHistoryText && !existingSurgical.includes(newHistoryText)
      ? [existingSurgical, newHistoryText].filter(Boolean).join('; ')
      : existingSurgical;

  const historyAdded =
    mergedChronic.length -
    (freshPatient.chronic_conditions?.length || 0) +
    (mergedAllergies.length - (freshPatient.allergies?.length || 0)) +
    (updatedSurgicalHistory !== existingSurgical ? 1 : 0);

  // 5. O/E Findings
  const newExam = (data.examination_findings || '').trim();
  const existingOe = freshEncounter.clinical_findings || '';
  const updatedOe =
    newExam && !existingOe.includes(newExam) ? [existingOe, newExam].filter(Boolean).join('\n') : existingOe;

  // 6. Dx (Primary Diagnosis)
  const incomingDx = data.primary_diagnosis?.trim() ? [data.primary_diagnosis.trim()] : [];
  const mergedDx = mergeUniqueStrings(freshEncounter.diagnosis, incomingDx);
  const diagnosesAdded = mergedDx.length - (freshEncounter.diagnosis?.length || 0);

  // 7. Advice & Follow-up
  const mergedAdvice = mergeUniqueStrings(freshEncounter.advice, data.advice);
  const adviceAdded = mergedAdvice.length - (freshEncounter.advice?.length || 0);
  const updatedFollowUp = freshEncounter.follow_up_text || data.follow_up_text || null;

  await db.patients.update(patientId, {
    chronic_conditions: mergedChronic,
    allergies: mergedAllergies,
    drug_history: mergedDrugHistory,
    medical_surgical_history: updatedSurgicalHistory,
    updated_at: ts,
    sync_status: 'pending',
  });

  await db.encounters.update(encounterId, {
    chief_complaints: mergedComplaints,
    vitals: updatedVitals,
    drug_history: mergedDrugHistory,
    clinical_findings: updatedOe,
    diagnosis: mergedDx,
    advice: mergedAdvice,
    follow_up_text: updatedFollowUp,
    updated_at: ts,
    sync_status: 'pending',
  });

  // 8. Investigations / Lab Reports mentioned orally
  const existingReportNames = new Set(existingReports.map((r) => r.test_name.toLowerCase().trim()));
  const labsToInsert: InvestigationReport[] = [];
  for (const inv of data.investigations_mentioned || []) {
    const tName = (inv.test_name || '').trim();
    if (!tName || existingReportNames.has(tName.toLowerCase())) continue;
    const metrics: Record<string, string | number> = { ...(inv.extracted_metrics || {}) };
    if (inv.result_summary && Object.keys(metrics).length === 0) {
      metrics['Result'] = inv.result_summary;
    }
    const id = generateUUID();
    insertedReportIds.push(id);
    existingReportNames.add(tName.toLowerCase());
    labsToInsert.push({
      id,
      tenant_id: freshPatient.tenant_id,
      patient_id: patientId,
      encounter_id: encounterId,
      test_name: tName,
      report_date: ts,
      cloud_file_url: null,
      extracted_metrics: metrics,
      abnormality_flags: Array.isArray(inv.abnormality_flags) ? inv.abnormality_flags : [],
      ai_summary: inv.result_summary || null,
      created_at: ts,
      updated_at: ts,
      sync_status: 'pending',
    });
  }
  if (labsToInsert.length > 0) {
    await db.investigation_reports.bulkPut(labsToInsert);
  }

  // 9. Suggested Medicines matched against MedEx catalog
  const existingBrandKeys = new Set(
    existingItems.map((m) => `${cleanBrandName(m.brand_name).toLowerCase()}|${(m.strength || '').toLowerCase()}`),
  );
  const rxToInsert: PrescriptionItem[] = [];
  for (const med of data.suggested_medicines || []) {
    const rawBrand = cleanBrandName(med.brand_name) || med.brand_name || '';
    if (!rawBrand) continue;

    // Match against local MedEx BD catalog ONLY when form matches (prevents Tab. Ace 500mg -> Drop. Ace!)
    const requestedForm = normalizeDosageForm(med.dosage_form);
    const requestedStrNorm = (med.strength || '').replace(/\s+/g, '').toLowerCase();
    let matchedBrand = rawBrand;
    let matchedGeneric = med.generic_name || '';
    let matchedForm = requestedForm;
    let matchedStrength = med.strength || '';

    const catalogHits = await searchMedicinesRanked(
      `${rawBrand} ${med.strength || ''}`.trim(),
      15,
    );
    const exactBrandHits = catalogHits.filter(
      (h) => cleanBrandName(h.brand_name).toLowerCase() === rawBrand.toLowerCase(),
    );
    const formMatchedHits = exactBrandHits.filter(
      (h) => normalizeDosageForm(h.dosage_form) === requestedForm,
    );
    const bestHit =
      formMatchedHits.find(
        (h) => requestedStrNorm && (h.strength || '').replace(/\s+/g, '').toLowerCase() === requestedStrNorm,
      ) || formMatchedHits[0];

    if (bestHit) {
      matchedBrand = cleanBrandName(bestHit.brand_name) || bestHit.brand_name;
      matchedGeneric = bestHit.generic_name || matchedGeneric;
      matchedForm = normalizeDosageForm(bestHit.dosage_form);
      matchedStrength = matchedStrength || bestHit.strength;
    }

    const dedupeKey = `${matchedBrand.toLowerCase()}|${matchedStrength.toLowerCase()}`;
    if (existingBrandKeys.has(dedupeKey)) continue;
    existingBrandKeys.add(dedupeKey);

    const cat = detectMedicineCategory(matchedForm, matchedBrand, matchedGeneric);
    const prof = getCategoryDosageProfile(cat, matchedBrand, matchedGeneric);
    const isIns = isInsulinMedication(matchedBrand, matchedGeneric);
    const isNonOral = cat !== 'oral_solid' && cat !== 'syrup';
    const resolvedRoute =
      cat === 'injection'
        ? detectInjectionRoute(matchedBrand, matchedGeneric, med.schedule, med.special_instructions)
        : prof.defaultRoute || '';
    const cleanedSchedule =
      cat === 'injection'
        ? (med.schedule || prof.defaultSchedule || 'দিনে ১ বার')
            .replace(/\s*\(\s*(?:s\.?\s*c\.?|i\.?\s*v\.?|i\.?\s*m\.?|subcut(?:aneous)?)\s*\)/gi, '')
            .trim()
        : med.schedule || prof.defaultSchedule || '1+0+1';

    const id = generateUUID();
    insertedRxIds.push(id);
    rxToInsert.push({
      id,
      tenant_id: freshPatient.tenant_id,
      encounter_id: encounterId,
      patient_id: patientId,
      brand_name: matchedBrand,
      generic_name: matchedGeneric,
      dosage_form: matchedForm,
      strength: matchedStrength,
      schedule: cleanedSchedule,
      meal_timing:
        isIns
          ? med.meal_timing || 'Before Meal'
          : isNonOral || prof.hideMealTiming
          ? ''
          : med.meal_timing || 'After Meal',
      duration: med.duration || prof.defaultDuration || '7 Days',
      special_instructions: '',
      route: resolvedRoute,
      created_at: new Date(Date.now() + rxToInsert.length * 10).toISOString(),
      updated_at: ts,
      sync_status: 'pending',
    });
  }
  if (rxToInsert.length > 0) {
    await db.prescription_items.bulkPut(rxToInsert);
  }

  const undo = async () => {
    await db.patients.put({ ...prevPatient, updated_at: new Date().toISOString(), sync_status: 'pending' });
    await db.encounters.put({ ...prevEncounter, updated_at: new Date().toISOString(), sync_status: 'pending' });
    if (insertedReportIds.length > 0) await db.investigation_reports.bulkDelete(insertedReportIds);
    if (insertedRxIds.length > 0) await db.prescription_items.bulkDelete(insertedRxIds);
  };

  return {
    summary: {
      complaintsAdded,
      vitalsUpdated,
      drugHistoryAdded,
      historyAdded,
      labsAdded: labsToInsert.length,
      diagnosesAdded,
      medicinesAdded: rxToInsert.length,
      adviceAdded,
    },
    undo,
  };
}
