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
  InvestigationReport,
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

  const insertedReportIds: string[] = [];
  const insertedRxIds: string[] = [];
  const addedVitalsKeys: Partial<Record<keyof Vitals, string>> = {};
  const addedComplaints: string[] = [];
  const addedDrugHistory: string[] = [];
  const addedChronic: string[] = [];
  const addedAllergies: string[] = [];
  const addedDx: string[] = [];
  const addedAdvice: string[] = [];
  let addedFollowUp: string | null = null;
  let addedOeText = '';
  let addedSurgicalText = '';

  const ts = new Date().toISOString();

  // 1. Chief Complaints
  const baseComplaints = freshEncounter.chief_complaints || [];
  const mergedComplaints = mergeUniqueStrings(baseComplaints, data.chief_complaints);
  addedComplaints.push(...mergedComplaints.slice(baseComplaints.length));
  const complaintsAdded = addedComplaints.length;

  // 2. Vitals — NEVER overwrite doctor-entered vitals; only fill blank fields!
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
  const incomingVitals: Partial<Vitals> = {
    bp: vIn.bp, pulse: vIn.pulse, temp: vIn.temp, weight: vIn.weight, spo2: vIn.spo2,
    fbs: extractedFbs || undefined, rbs: extractedRbs || undefined,
  };
  const updatedVitals: Vitals = { ...prevVitals };
  let vitalsUpdated = 0;
  (['bp', 'pulse', 'temp', 'weight', 'spo2', 'fbs', 'rbs'] as Array<keyof Vitals>).forEach((k) => {
    if (!prevVitals[k] && incomingVitals[k]) {
      updatedVitals[k] = incomingVitals[k];
      addedVitalsKeys[k] = incomingVitals[k];
      vitalsUpdated++;
    }
  });

  // 3. Drug History (fix [] truthy bug that wiped patient's prior drug_history!)
  const encDh = freshEncounter.drug_history && freshEncounter.drug_history.length > 0 ? freshEncounter.drug_history : [];
  const patDh = freshPatient.drug_history && freshPatient.drug_history.length > 0 ? freshPatient.drug_history : [];
  const baseDrugHistory = mergeUniqueStrings(patDh, encDh);
  const mergedDrugHistory = mergeUniqueStrings(baseDrugHistory, data.drug_history);
  addedDrugHistory.push(...mergedDrugHistory.slice(baseDrugHistory.length));
  const drugHistoryAdded = addedDrugHistory.length;

  // 4. Chronic Conditions, Allergies & History Notes (Patient)
  const baseChronic = freshPatient.chronic_conditions || [];
  const mergedChronic = mergeUniqueStrings(baseChronic, data.chronic_conditions);
  addedChronic.push(...mergedChronic.slice(baseChronic.length));
  const baseAllergies = freshPatient.allergies || [];
  const mergedAllergies = mergeUniqueStrings(baseAllergies, data.allergies);
  addedAllergies.push(...mergedAllergies.slice(baseAllergies.length));
  const newHistoryText = (data.history_notes || []).map((n) => n.trim()).filter(Boolean).join('; ');
  const existingSurgical = freshPatient.medical_surgical_history || '';
  const updatedSurgicalHistory =
    newHistoryText && !existingSurgical.includes(newHistoryText)
      ? [existingSurgical, newHistoryText].filter(Boolean).join('; ')
      : existingSurgical;
  if (updatedSurgicalHistory !== existingSurgical) addedSurgicalText = newHistoryText;

  const historyAdded = addedChronic.length + addedAllergies.length + (addedSurgicalText ? 1 : 0);

  // 5. O/E Findings
  const newExam = (data.examination_findings || '').trim();
  const existingOe = freshEncounter.clinical_findings || '';
  const updatedOe =
    newExam && !/^(not specified|none|n\/a)$/i.test(newExam) && !existingOe.includes(newExam)
      ? [existingOe, newExam].filter(Boolean).join('\n')
      : existingOe;
  if (updatedOe !== existingOe) addedOeText = newExam;

  // 6. Dx (Primary Diagnosis)
  const baseDx = freshEncounter.diagnosis || [];
  const incomingDx = data.primary_diagnosis?.trim() ? [data.primary_diagnosis.trim()] : [];
  const mergedDx = mergeUniqueStrings(baseDx, incomingDx);
  addedDx.push(...mergedDx.slice(baseDx.length));
  const diagnosesAdded = addedDx.length;

  // 7. Advice & Follow-up
  const baseAdvice = freshEncounter.advice || [];
  const mergedAdvice = mergeUniqueStrings(baseAdvice, data.advice);
  addedAdvice.push(...mergedAdvice.slice(baseAdvice.length));
  const adviceAdded = addedAdvice.length;
  const updatedFollowUp = freshEncounter.follow_up_text || data.follow_up_text || null;
  if (!freshEncounter.follow_up_text && data.follow_up_text) addedFollowUp = data.follow_up_text;

  // 8. Investigations / Lab Reports (dedupe by THIS encounter_id only, not full history!)
  const existingReportNames = new Set(
    existingReports.filter((r) => r.encounter_id === encounterId).map((r) => r.test_name.toLowerCase().trim()),
  );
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
    existingItems.map((m) => `${cleanBrandName(m.brand_name).toLowerCase()}|${(m.strength || '').toLowerCase()}|${normalizeDosageForm(m.dosage_form).toLowerCase()}`),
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

    const dedupeKey = `${matchedBrand.toLowerCase()}|${matchedStrength.toLowerCase()}|${matchedForm.toLowerCase()}`;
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
  await db.transaction('rw', [db.patients, db.encounters, db.investigation_reports, db.prescription_items], async () => {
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
    if (labsToInsert.length > 0) await db.investigation_reports.bulkPut(labsToInsert);
    if (rxToInsert.length > 0) await db.prescription_items.bulkPut(rxToInsert);
  });

  // Non-destructive atomic Undo: only removes values inserted by AI, preserving concurrent manual edits
  const undo = async () => {
    const strip = (arr: string[] | undefined, toRemove: string[]) => {
      const rem = new Set(toRemove.map((s) => s.toLowerCase()));
      return (arr || []).filter((x) => !rem.has(x.toLowerCase()));
    };
    const undoTs = new Date().toISOString();
    await db.transaction('rw', [db.patients, db.encounters, db.investigation_reports, db.prescription_items], async () => {
      const [curP, curE] = await Promise.all([db.patients.get(patientId), db.encounters.get(encounterId)]);
      if (curP) {
        const nextSurg = addedSurgicalText
          ? (curP.medical_surgical_history || '').replace(`; ${addedSurgicalText}`, '').replace(addedSurgicalText, '').trim()
          : curP.medical_surgical_history;
        await db.patients.update(patientId, {
          chronic_conditions: strip(curP.chronic_conditions, addedChronic),
          allergies: strip(curP.allergies, addedAllergies),
          drug_history: strip(curP.drug_history, addedDrugHistory),
          medical_surgical_history: nextSurg,
          updated_at: undoTs,
          sync_status: 'pending',
        });
      }
      if (curE) {
        const nextVitals: Vitals = { ...curE.vitals };
        (Object.keys(addedVitalsKeys) as Array<keyof Vitals>).forEach((k) => {
          if (nextVitals[k] === addedVitalsKeys[k]) nextVitals[k] = '';
        });
        const nextOe = addedOeText ? (curE.clinical_findings || '').replace(`\n${addedOeText}`, '').replace(addedOeText, '').trim() : curE.clinical_findings;
        await db.encounters.update(encounterId, {
          chief_complaints: strip(curE.chief_complaints, addedComplaints),
          vitals: nextVitals,
          drug_history: strip(curE.drug_history, addedDrugHistory),
          clinical_findings: nextOe,
          diagnosis: strip(curE.diagnosis, addedDx),
          advice: strip(curE.advice, addedAdvice),
          follow_up_text: curE.follow_up_text === addedFollowUp ? null : curE.follow_up_text,
          updated_at: undoTs,
          sync_status: 'pending',
        });
      }
      if (insertedReportIds.length > 0) await db.investigation_reports.bulkDelete(insertedReportIds);
      if (insertedRxIds.length > 0) await db.prescription_items.bulkDelete(insertedRxIds);
    });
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
