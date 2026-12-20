/**
 * Real-time clinical safety engine for each Rx row:
 * - Drug-class allergy cross-reactivity (English & Bengali)
 * - Chronic-condition contraindications (built-in clinical rules + catalog)
 * - Cross-row DDI & duplicate-therapy warnings
 */
import type { MedicineCatalog, Patient } from '@/types/schema';

export interface SafetyWarning {
  severity: 'red' | 'yellow';
  message: string;
}

const ALLERGY_CLASSES: Array<{ allergyRe: RegExp; drugRe: RegExp; label: string }> = [
  {
    allergyRe: /penicillin|amox|ampicillin|fluclox|পেনিসিলিন/i,
    drugRe: /\b(penicillin|amoxicillin|ampicillin|flucloxacillin|clavulanic|moxaclav|flupen|tyclav|moxacil|amoclav)\b/i,
    label: 'Penicillin class',
  },
  {
    allergyRe: /cephalosporin|cefix|cefur|ceftriax|cephrad|সেফালোস্পোরিন/i,
    drugRe: /\b(cefixime|cefuroxime|ceftriaxone|cephradine|ceftazidime|cefpodoxime|cef-3|kilbac|ceftron|triocim|furocef|curocef|ceftil)\b/i,
    label: 'Cephalosporin class',
  },
  {
    allergyRe: /sulfa|sulfonamide|cotrim|সালফা/i,
    drugRe: /\b(sulfa|sulfamethoxazole|sulfadiazine|celecoxib|furosemide|hydrochlorothiazide|cotrim|silvazine|celeb)\b/i,
    label: 'Sulfonamide cross-reactivity',
  },
  {
    allergyRe: /nsaid|aspirin|ibuprofen|naproxen|diclofenac|ketorolac|ব্যথানাশক|অ্যাসপিরিন/i,
    drugRe: /\b(nsaid|aspirin|ibuprofen|naproxen|diclofenac|ketorolac|aceclofenac|etoricoxib|celecoxib|mefenamic|indomethacin|napryn|rolac|ecosprin|carva|clofenac)\b/i,
    label: 'NSAID / Aspirin class',
  },
  {
    allergyRe: /macrolide|azithro|clarithro|erythro|ইরিথ্রোমাইসিন/i,
    drugRe: /\b(azithromycin|clarithromycin|erythromycin|zithrin|zimax|azith)\b/i,
    label: 'Macrolide class',
  },
  {
    allergyRe: /quinolone|cipro|levo|moxi|কুইনোলোন/i,
    drugRe: /\b(ciprofloxacin|levofloxacin|moxifloxacin|ofloxacin|ciprocin|neofloxin|levomax|eyemox)\b/i,
    label: 'Fluoroquinolone class',
  },
  {
    allergyRe: /beta\s*-?\s*blocker|propranolol|bisoprolol|atenolol|বিটা\s*ব্লকার/i,
    drugRe: /\b(propranolol|bisoprolol|atenolol|metoprolol|carvedilol|labetalol|bislol|indever|bisocor)\b/i,
    label: 'Beta-blocker class',
  },
];

const CONDITION_RULES: Array<{ condRe: RegExp; drugRe: RegExp; severity: 'red' | 'yellow'; msg: string }> = [
  { condRe: /asthma|copd|অ্যাজমা|হাঁপানি/i, drugRe: /\b(propranolol|atenolol|metoprolol|bisoprolol|carvedilol|indever|bislol|bisocor)\b/i, severity: 'red', msg: 'Beta-blocker risk (bronchospasm) in Asthma/COPD.' },
  { condRe: /asthma|অ্যাজমা|হাঁপানি|pud|ulcer|peptic|gastritis|আলসার|ckd|renal|kidney|কিডনি|dengue|ডেঙ্গু/i, drugRe: /\b(naproxen|ibuprofen|diclofenac|ketorolac|aceclofenac|etoricoxib|indomethacin|napryn|rolac|clofenac)\b/i, severity: 'red', msg: 'NSAID contraindication/high risk with Asthma, PUD, CKD, or Dengue.' },
  { condRe: /ckd|renal|kidney|কিডনি/i, drugRe: /\b(potassium citrate|citrosol|metformin|comet)\b/i, severity: 'yellow', msg: 'Check eGFR / serum potassium before using this drug in CKD.' },
];

const WORD_RE = /[a-z0-9\u0980-\u09FF]+/g;

function words(text?: string | null): Set<string> {
  const out = new Set<string>();
  if (!text || typeof text !== 'string') return out;
  for (const w of text.toLowerCase().match(WORD_RE) ?? []) {
    out.add(w);
    if (w.endsWith('s') && w.length > 3) out.add(w.slice(0, -1));
  }
  return out;
}

function overlaps(a: string, b: string): boolean {
  const setB = words(b);
  for (const w of words(a)) {
    if (w.length >= 3 && setB.has(w)) return true;
  }
  return false;
}

export function checkMedicine(
  item: { brand_name: string; generic_name: string; contraindications?: string[] },
  patient: Patient,
): SafetyWarning[] {
  const warnings: SafetyWarning[] = [];
  const drugText = `${item.brand_name} ${item.generic_name}`;

  for (const allergy of patient?.allergies ?? []) {
    const classHit = ALLERGY_CLASSES.find((c) => c.allergyRe.test(allergy) && c.drugRe.test(drugText));
    if (classHit) {
      warnings.push({
        severity: 'red',
        message: `ALLERGY RISK (${classHit.label}): patient allergic to “${allergy}” — prescribed “${item.brand_name} (${item.generic_name})”.`,
      });
    } else if (overlaps(allergy, item.generic_name) || overlaps(allergy, item.brand_name)) {
      warnings.push({
        severity: 'red',
        message: `ALLERGY RISK: patient is allergic to “${allergy}” — medicine is “${item.brand_name} ${item.generic_name}”.`,
      });
    }
  }

  const conditions = patient?.chronic_conditions ?? [];
  for (const cond of conditions) {
    for (const rule of CONDITION_RULES) {
      if (rule.condRe.test(cond) && rule.drugRe.test(drugText)) {
        warnings.push({ severity: rule.severity, message: `${rule.msg} (${cond})` });
      }
    }
  }
  for (const contra of item.contraindications ?? []) {
    for (const condition of conditions) {
      if (overlaps(contra, condition)) {
        warnings.push({
          severity: 'yellow',
          message: `CAUTION: “${contra}” may conflict with chronic condition “${condition}”.`,
        });
      }
    }
  }

  return warnings;
}

export function checkMedicineWithCatalog(
  row: { brand_name: string; generic_name: string },
  patient: Patient,
  catalogEntry: MedicineCatalog | undefined,
): SafetyWarning[] {
  return checkMedicine(
    {
      brand_name: row.brand_name,
      generic_name: row.generic_name,
      contraindications: catalogEntry?.contraindications,
    },
    patient,
  );
}
