/**
 * AI-Assisted Smart Dosing & Chronotherapy Engine.
 * Calibrates dosage, formulation, and timing by age (<12 pediatric), weight, and vitals.
 */
import type { MealTiming, Patient, PrescriptionItem, Vitals } from '@/types/schema';
import { parseBP } from './vitalsService';
import { detectMedicineCategory } from './medicineRouteService';
import { normalizeDosageForm } from '@/lib/prescriptionFormatters';
import {
  calculateParacetamolDose,
  calculateTopicalSpecialtyDose,
} from './pediatricAntipyreticDosing';

export interface DoseProposal {
  hasAdjustment: boolean;
  dosage_form?: PrescriptionItem['dosage_form'];
  strength?: string;
  schedule?: string;
  meal_timing?: MealTiming;
  duration?: string;
  special_instructions?: string;
  reason?: string;
  badge?: string;
}

function parseNum(val?: string | number): number | null {
  if (val === undefined || val === null) return null;
  const match = String(val).match(/[-+]?[0-9]*\.?[0-9]+/);
  return match ? parseFloat(match[0]) : null;
}

export function getPatientAgeYears(patient?: Partial<Patient> | null): number {
  if (!patient) return 30;
  if (patient.age_unit === 'days' && typeof patient.age_days === 'number') return patient.age_days / 365;
  if (patient.age_unit === 'months' && typeof patient.age_months === 'number') return patient.age_months / 12;
  if (patient.age_unit === 'days' && typeof patient.age === 'number') return patient.age / 365;
  if (patient.age_unit === 'months' && typeof patient.age === 'number') return patient.age / 12;
  const y = typeof patient.age === 'number' ? patient.age : 30;
  const m = typeof patient.age_months === 'number' ? patient.age_months : 0;
  const d = typeof patient.age_days === 'number' ? patient.age_days : 0;
  return y + m / 12 + d / 365;
}

function hasWord(text: string, words: string[]): boolean {
  return words.some((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text));
}

export function calculateSmartDose(
  med: { brand_name: string; generic_name?: string; dosage_form?: PrescriptionItem['dosage_form']; strength?: string },
  patient: Patient,
  vitals?: Partial<Vitals> | null,
): DoseProposal {
  const name = (med.brand_name + ' ' + (med.generic_name || '')).toLowerCase();
  const rawWeight = parseNum(vitals?.weight);
  const weight = rawWeight !== null && rawWeight > 0 && rawWeight <= 250 ? rawWeight : null;
  const patientAge = getPatientAgeYears(patient);
  const isPediatric = patientAge < 12;
  const isInfant = patientAge < 1;
  const temp = parseNum(vitals?.temp);
  const isFever = temp !== null && (temp >= 100 || (temp <= 45 && temp >= 38));
  const { sbp, dbp } = parseBP(vitals?.bp);
  const pulse = parseNum(vitals?.pulse);
  const isHighBP = (sbp !== null && sbp >= 140) || (dbp !== null && dbp >= 90);

  const category = detectMedicineCategory(med.dosage_form, med.brand_name, med.generic_name);
  const normalizedForm = normalizeDosageForm(med.dosage_form);

  // Never force non-oral preparations into Syrup or Oral Drops
  if (category !== 'oral_solid' && category !== 'syrup') {
    const topicalProposal = calculateTopicalSpecialtyDose(name, normalizedForm, med.strength);
    if (topicalProposal) return topicalProposal;
    return { hasAdjustment: false };
  }

  // 1. Paracetamol / Acetaminophen (word-boundary safe — avoids Aceclofenac, Lonapam, Alerfast)
  if (hasWord(name, ['paracetamol', 'acetaminophen', 'napa', 'ace', 'fast', 'renova', 'pyralgin', 'parapyrol'])) {
    return calculateParacetamolDose(patientAge, weight, isPediatric, isInfant, isFever, temp, med.strength);
  }

  // 2. PPIs (keep catalog strength; never force adult 40mg/day onto infants)
  if (hasWord(name, ['omeprazole', 'esomeprazole', 'pantoprazole', 'rabeprazole', 'dexlansoprazole', 'lansoprazole', 'seclo', 'maxpro', 'sergel', 'finix', 'nexum', 'pantonix'])) {
    if (isPediatric) {
      return {
        hasAdjustment: true,
        dosage_form: med.dosage_form || 'Syr',
        strength: med.strength || '',
        schedule: 'ওজন অনুযায়ী',
        meal_timing: 'Before Meal',
        duration: '14 Days',
        special_instructions: '',
        reason: 'Pediatric PPI requires weight-calibrated dosing before meals.',
        badge: 'Pediatric PPI Check',
      };
    }
    return {
      hasAdjustment: true,
      dosage_form: 'Cap',
      strength: med.strength || '20mg',
      schedule: '1+0+1',
      meal_timing: 'Before Meal',
      duration: '14 Days',
      special_instructions: '',
      reason: 'Gastric acid suppression: optimal 30 mins before meals.',
      badge: 'Before Meal (PPI)',
    };
  }

  // 3. Antihypertensives (no pediatric auto-dosing, no unsafe BD doubling)
  if (hasWord(name, ['amlodipine', 'losartan', 'telmisartan', 'olmesartan', 'bisoprolol', 'atenolol', 'metoprolol', 'ramipril', 'camlosart', 'osartil', 'bizoran', 'angilock', 'bislol'])) {
    if (isPediatric || (sbp !== null && sbp < 100)) return { hasAdjustment: false };
    const isBetaBlocker = hasWord(name, ['bisoprolol', 'atenolol', 'metoprolol', 'propranolol', 'bislol']);
    if (isBetaBlocker && pulse !== null && pulse < 55) return { hasAdjustment: false };
    return {
      hasAdjustment: true,
      dosage_form: 'Tab',
      strength: med.strength || '',
      schedule: '1+0+0',
      meal_timing: 'After Meal',
      duration: '30 Days',
      special_instructions: '',
      reason: isHighBP ? `Elevated BP (${sbp}/${dbp} mmHg). Verify target dose before titration.` : 'Daily cardiovascular maintenance dose.',
      badge: isHighBP ? `HTN (${sbp}/${dbp})` : 'Morning Regimen',
    };
  }

  // 4. Statins
  if (hasWord(name, ['atorvastatin', 'rosuvastatin', 'simvastatin', 'atova', 'rosuva', 'lipicon', 'atorva'])) {
    if (isPediatric) return { hasAdjustment: false };
    return {
      hasAdjustment: true,
      dosage_form: 'Tab',
      strength: med.strength || '10mg',
      schedule: '0+0+1',
      meal_timing: 'After Meal',
      duration: '30 Days',
      special_instructions: '',
      reason: 'Statins have maximal hepatic efficacy when taken at bedtime.',
      badge: 'Bedtime Statin',
    };
  }

  // 5. Montelukast (uses true fractional patientAge; skip < 6 months)
  if (hasWord(name, ['montelukast', 'monas', 'provair', 'montene'])) {
    if (patientAge < 0.5) return { hasAdjustment: false };
    const pediatricDose = patientAge < 6 ? '4mg' : patientAge < 15 ? '5mg' : '10mg';
    return {
      hasAdjustment: true,
      dosage_form: patientAge < 2 ? 'Sachet' : 'Tab',
      strength: patientAge < 15 ? pediatricDose : (med.strength || '10mg'),
      schedule: '0+0+1',
      meal_timing: 'After Meal',
      duration: '14-30 Days',
      special_instructions: '',
      reason: 'Leukotriene receptor antagonist: evening administration recommended.',
      badge: patientAge < 15 ? `Pediatric ${pediatricDose}` : 'Evening Dose',
    };
  }

  // 6. Azithromycin (weight-based in children: 10 mg/kg OD, max 500 mg)
  if (hasWord(name, ['azithromycin', 'zithrin', 'zimax', 'azith'])) {
    if (isPediatric) {
      if (weight === null) {
        return {
          hasAdjustment: true,
          dosage_form: 'Syr',
          strength: '200mg/5ml',
          schedule: 'ওজন অনুযায়ী (১০ মিগ্রা/কেজি OD)',
          meal_timing: 'Before Meal',
          duration: '3 Days',
          special_instructions: '',
          reason: 'Record weight for safe pediatric Azithromycin dosing (10 mg/kg/day).',
          badge: 'Weight Needed',
        };
      }
      const doseMg = Math.min(500, Math.round(weight * 10));
      const ml = Math.round((doseMg / 200) * 5 * 10) / 10;
      return {
        hasAdjustment: true,
        dosage_form: 'Syr',
        strength: '200mg/5ml',
        schedule: `${ml} মি.লি. করে দিনে ১ বার`,
        meal_timing: 'Before Meal',
        duration: '3 Days',
        special_instructions: '',
        reason: `Pediatric ${weight}kg: 10 mg/kg OD = ${doseMg}mg (~${ml}ml), max 500mg.`,
        badge: `Pediatric ${doseMg}mg OD`,
      };
    }
    return {
      hasAdjustment: true,
      dosage_form: 'Tab',
      strength: med.strength || '500mg',
      schedule: '1+0+0',
      meal_timing: 'Before Meal',
      duration: '3 Days',
      special_instructions: '',
      reason: 'Macrolide once-daily course.',
      badge: 'Once Daily',
    };
  }

  // 7. Cefixime (weight-based in children: 8 mg/kg/day divided BD = 4 mg/kg/dose, max 200 mg/dose)
  if (hasWord(name, ['cefixime', 'cef-3', 'triocim', 'cefix'])) {
    if (isPediatric) {
      if (weight === null) {
        return {
          hasAdjustment: true,
          dosage_form: 'Syr',
          strength: '100mg/5ml',
          schedule: 'ওজন অনুযায়ী (৮ মিগ্রা/কেজি/দিন BD)',
          meal_timing: 'After Meal',
          duration: '7 Days',
          special_instructions: '',
          reason: 'Record weight for safe pediatric Cefixime dosing (8 mg/kg/day divided BD).',
          badge: 'Weight Needed',
        };
      }
      const perDoseMg = Math.min(200, Math.round(weight * 4));
      const ml = Math.round((perDoseMg / 100) * 5 * 10) / 10;
      return {
        hasAdjustment: true,
        dosage_form: 'Syr',
        strength: '100mg/5ml',
        schedule: `${ml} মি.লি. করে দিনে ২ বার`,
        meal_timing: 'After Meal',
        duration: '7 Days',
        special_instructions: '',
        reason: `Pediatric ${weight}kg: 4 mg/kg BD = ${perDoseMg}mg/dose (~${ml}ml), max 200mg/dose.`,
        badge: `Pediatric ${perDoseMg}mg BD`,
      };
    }
    return {
      hasAdjustment: true,
      dosage_form: 'Cap',
      strength: med.strength || '200mg',
      schedule: '1+0+1',
      meal_timing: 'After Meal',
      duration: '7 Days',
      special_instructions: '',
      reason: 'Standard 3rd-generation cephalosporin regimen.',
      badge: 'Cefixime 7-Day',
    };
  }

  // 8. Domperidone (0.25 mg/kg/dose, max 10mg; QTc caution in infants)
  if (hasWord(name, ['domperidone', 'omidon', 'motigut', 'deflux'])) {
    if (isPediatric) {
      if (isInfant || weight === null) {
        return {
          hasAdjustment: true,
          dosage_form: isInfant ? 'Drop' : 'Syr',
          strength: isInfant ? '5mg/ml' : '5mg/5ml',
          schedule: 'ওজন অনুযায়ী (০.২৫ মিগ্রা/কেজি)',
          meal_timing: 'Before Meal',
          duration: '3 Days',
          special_instructions: '',
          reason: 'Record weight for safe Domperidone dosing (0.25 mg/kg/dose; avoid excess due to QTc risk).',
          badge: 'Weight Needed',
        };
      }
      const doseMg = Math.min(10, Math.round(weight * 0.25 * 10) / 10);
      const ml = Math.round(doseMg * 10) / 10; // 5mg/5ml = 1mg/ml
      return {
        hasAdjustment: true,
        dosage_form: 'Syr',
        strength: '5mg/5ml',
        schedule: `${ml} মি.লি. করে দিনে ৩ বার`,
        meal_timing: 'Before Meal',
        duration: '3 Days',
        special_instructions: '',
        reason: `Pediatric ${weight}kg: 0.25 mg/kg/dose = ${doseMg}mg (~${ml}ml).`,
        badge: `Pediatric ${doseMg}mg TDS`,
      };
    }
    return {
      hasAdjustment: true,
      dosage_form: 'Tab',
      strength: '10mg',
      schedule: '1+0+1',
      meal_timing: 'Before Meal',
      duration: '5 Days',
      special_instructions: '',
      reason: 'Upper GI prokinetic motility agent.',
      badge: 'Before Meal',
    };
  }

  // 9. Metformin
  if (hasWord(name, ['metformin', 'comet'])) {
    if (isPediatric) return { hasAdjustment: false };
    return {
      hasAdjustment: true,
      dosage_form: 'Tab',
      strength: med.strength || '500mg',
      schedule: '1+0+1',
      meal_timing: 'With Meal',
      duration: '30 Days',
      special_instructions: '',
      reason: 'First-line biguanide insulin sensitizer.',
      badge: 'With Meal',
    };
  }

  // NEVER auto-convert arbitrary tablets (Warfarin, Clonazepam, Cipro, etc.) into pediatric Drop/Syr!
  return { hasAdjustment: false };
}
