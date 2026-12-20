/**
 * MedRecord — Specialized Pediatric Antipyretic & Topical Protocol Dosing.
 * Calibrated to authentic Bangladesh MedEx concentrations (Paracetamol Drop = 80 mg/ml).
 */
import { toBengaliNumerals } from '@/lib/prescriptionFormatters';
import type { DoseProposal } from './dosingEngine';

function hasWord(text: string, terms: string[]): boolean {
  return terms.some((t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text));
}

export function calculateTopicalSpecialtyDose(
  name: string,
  normalizedForm: string,
  medStrength?: string,
): DoseProposal | null {
  // Never force ear drops / shampoos / lotions into Cream
  if (normalizedForm === 'Drop' || normalizedForm === 'Spray' || normalizedForm === 'Solution' || normalizedForm === 'Inhaler' || normalizedForm === 'Pessary' || normalizedForm === 'Supp') {
    return null;
  }

  const isScabies = hasWord(name, ['permethrin', 'scabex', 'lorex', 'permin']) || name.includes('পারমিন');
  if (isScabies) {
    return {
      hasAdjustment: true,
      dosage_form: normalizedForm === 'Lotion' ? 'Lotion' : 'Cream',
      strength: medStrength || '5% w/w',
      schedule: '১ বার (রাতে)',
      meal_timing: undefined,
      duration: '১ দিন (৭ দিন পর পুনরায়)',
      special_instructions: '',
      reason: 'স্ক্যাবিস পারমেথ্রিন ৫% সারা শরীরে ওভারনাইট অ্যাপ্লিকেশন।',
      badge: 'Scabies Protocol',
    };
  }

  const isAntifungal =
    hasWord(name, ['afun', 'clotrimazole', 'miconazole', 'econazole', 'ketoconazole', 'fungidal']) ||
    name.includes('এফান');
  if (isAntifungal) {
    return {
      hasAdjustment: true,
      dosage_form: normalizedForm === 'Lotion' || normalizedForm === 'Gel' || normalizedForm === 'Oint' ? normalizedForm : 'Cream',
      strength: medStrength || '1%',
      schedule: 'দিনে ২ বার',
      meal_timing: undefined,
      duration: '১৪-২১ দিন',
      special_instructions: '',
      reason: 'টপিক্যাল অ্যান্টিফাংগাল ত্বকের সংক্রমণ প্রটোকল।',
      badge: 'Topical Antifungal',
    };
  }

  const isTopicalSteroid =
    hasWord(name, ['halovar', 'halovate', 'halobetasol', 'clobetasol', 'dermasol', 'betnovate']) ||
    name.includes('হ্যালোভার') ||
    name.includes('হ্যালোভেট');
  if (isTopicalSteroid) {
    return {
      hasAdjustment: true,
      dosage_form: normalizedForm === 'Oint' || normalizedForm === 'Lotion' ? normalizedForm : 'Cream',
      strength: medStrength || '0.05%',
      schedule: 'রাতে ১ বার',
      meal_timing: undefined,
      duration: '৭-১০ দিন',
      special_instructions: '',
      reason: 'টপিক্যাল কর্টিকোস্টেরয়েড স্কিন অ্যাপ্লিকেশন।',
      badge: 'Topical Steroid',
    };
  }

  return null;
}

export function calculateParacetamolDose(
  patientAge: number,
  weight: number | null,
  isPediatric: boolean,
  isInfant: boolean,
  isFever: boolean,
  temp: number | null,
  medStrength?: string,
): DoseProposal {
  const safeWeight = weight !== null && weight > 0 ? weight : null;

  if (isPediatric) {
    // Authentic BD MedEx Paracetamol Drops = 80 mg/ml (20 drops ≈ 1 ml)
    if (isInfant || (safeWeight !== null && safeWeight < 10) || patientAge < 1) {
      if (patientAge < 0.25) {
        return {
          hasAdjustment: true,
          dosage_form: 'Drop',
          strength: '80 mg/ml',
          schedule: 'ওজন অনুযায়ী (নবজাতকে জরুরি মূল্যায়ন)',
          meal_timing: 'After Meal',
          duration: '3 Days',
          special_instructions: '',
          reason: 'Fever in infant <3 months requires urgent sepsis evaluation before antipyretics.',
          badge: 'Infant <3m Caution',
        };
      }
      if (safeWeight === null) {
        return {
          hasAdjustment: true,
          dosage_form: 'Drop',
          strength: '80 mg/ml',
          schedule: 'ওজন অনুযায়ী (১৫ মিগ্রা/কেজি প্রতিবার)',
          meal_timing: 'After Meal',
          duration: '3 Days',
          special_instructions: '',
          reason: 'Record weight for safe Paracetamol drop calculation (80 mg/ml).',
          badge: 'Weight Needed',
        };
      }
      const doseMg = Math.min(160, Math.max(20, Math.round(safeWeight * 15)));
      const drops = Math.max(4, Math.round((doseMg / 80) * 20));
      return {
        hasAdjustment: true,
        dosage_form: 'Drop',
        strength: '80 mg/ml',
        schedule: `${toBengaliNumerals(drops)} ফোঁটা করে দিনে ৩-৪ বার (জ্বর থাকলে SOS)`,
        meal_timing: 'After Meal',
        duration: '3 Days',
        special_instructions: '',
        reason: `Infant ${safeWeight}kg: 15 mg/kg = ${doseMg}mg (~${drops} drops of 80 mg/ml).`,
        badge: `Infant ${doseMg}mg`,
      };
    }

    if (safeWeight !== null) {
      // Strictly cap single dose at 1000 mg (adult max) and max 4 doses/day (4g/day)
      const doseMg = Math.min(1000, Math.round(safeWeight * 15));
      if (doseMg >= 500) {
        return {
          hasAdjustment: true,
          dosage_form: 'Tab',
          strength: '500mg',
          schedule: doseMg >= 900 ? '2+2+2' : '1+1+1',
          meal_timing: 'After Meal',
          duration: '3 Days',
          special_instructions: '',
          reason: `Weight ${safeWeight}kg: capped safely at ${doseMg >= 900 ? 1000 : 500}mg/dose (max 4g/day).`,
          badge: `Max-Capped ${doseMg >= 900 ? 1000 : 500}mg`,
        };
      }
      const ml = Math.round((doseMg / 120) * 5 * 10) / 10;
      return {
        hasAdjustment: true,
        dosage_form: 'Syr',
        strength: '120mg/5ml',
        schedule: `${toBengaliNumerals(ml)} মি.লি. করে দিনে ৩-৪ বার (জ্বর থাকলে SOS)`,
        meal_timing: 'After Meal',
        duration: '3 Days',
        special_instructions: '',
        reason: `Pediatric weight ${safeWeight}kg: 15 mg/kg = ${doseMg}mg (~${ml}ml of 120mg/5ml), max 4 doses/day.`,
        badge: `Pediatric ${doseMg}mg (~${ml}ml)`,
      };
    }

    let mlText = '৫ মি.লি. (১ চামচ)';
    if (patientAge < 2) mlText = '২.৫ মি.লি. (আধা চামচ)';
    else if (patientAge <= 5) mlText = '৫ মি.লি. (১ চামচ)';
    else if (patientAge <= 8) mlText = '৭.৫ মি.লি. (১.৫ চামচ)';
    else mlText = '১০ মি.লি. (২ চামচ)';

    return {
      hasAdjustment: true,
      dosage_form: 'Syr',
      strength: '120mg/5ml',
      schedule: `${mlText} করে দিনে ৩-৪ বার (জ্বর থাকলে SOS)`,
      meal_timing: 'After Meal',
      duration: '3 Days',
      special_instructions: '',
      reason: 'Age-appropriate pediatric oral suspension.',
      badge: 'Pediatric Syrup',
    };
  }

  if (isFever) {
    return {
      hasAdjustment: true,
      dosage_form: 'Tab',
      strength: medStrength || '500mg',
      schedule: '1+1+1+1 (every 6 hrs)',
      meal_timing: 'After Meal',
      duration: '3-5 Days',
      special_instructions: '',
      reason: `Active fever detected (${temp}°F). Max 4 g/day.`,
      badge: 'Fever SOS Dosing',
    };
  }

  return { hasAdjustment: false };
}
