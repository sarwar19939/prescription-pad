/**
 * CDSS Rule-Based Prescription Safety & Contradiction Audit Engine.
 * Analyzes prescribed drugs against patient conditions, allergies, and drug history.
 */
import type { PrescriptionContradiction } from '@/services/aiClinicalCopilot';

interface AuditContext {
  complaints?: string[];
  conditions?: string[];
  allergies?: string[];
  drugHistory?: string[];
  currentMeds?: string[];
  patientAge?: number;
}

export function auditPrescriptionContradictions(ctx: AuditContext): {
  contradictions: PrescriptionContradiction[];
  auditStatus: 'clean' | 'warnings_found';
  auditSummary: string;
} {
  const complaints = ctx.complaints || [];
  const conditions = ctx.conditions || [];
  const allergies = ctx.allergies || [];
  const drugHistory = ctx.drugHistory || [];
  const currentMeds = ctx.currentMeds || [];
  const patientAge = ctx.patientAge ?? 35;

  const medsText = currentMeds.join(' ').toLowerCase();
  const dhText = drugHistory.join(' ').toLowerCase();
  const condText = `${conditions.join(' ')} ${complaints.join(' ')}`.toLowerCase();

  const contradictions: PrescriptionContradiction[] = [];

  // Check A: NSAID with PUD / Gastric History, CKD, Aspirin/Anticoagulant, or Dengue
  const hasNsaid = /\b(ketorolac|torax|rolac|naproxen|napryn|anflam|diclofenac|clofenac|aceclofenac|flexi|meloxicam|ibuprofen|etoricoxib|celecoxib|indomethacin|piroxicam|mefenamic)\b/i.test(medsText);
  const hasGastricOrPud = /pud|peptic|ulcer|gastritis|gerd|আলসার|গ্যাস্ট্রিক/i.test(condText);
  const hasCkd = /ckd|kidney|renal|ক্রিয়েটিনিন/i.test(condText);
  const hasDengue = /dengue|ডেঙ্গু/i.test(condText);
  const hasAspirinInDh = /\b(aspirin|clopidogrel|ecosprin|carva|anclog|plagrin|lopirel|warfarin|rivaroxaban|apixaban|heparin|enoxaparin|clexane)\b/i.test(dhText);

  if (hasNsaid && (hasGastricOrPud || hasAspirinInDh || hasDengue)) {
    contradictions.push({
      severity: 'critical',
      medicine: 'ব্যথানাশক ওষুধ (NSAID)',
      issue: hasDengue ? 'ডেঙ্গু সন্দেহে NSAID মারাত্মক ঝুঁকিপূর্ণ।' : 'রোগীর পেপটিক আলসার/গ্যাস্ট্রিকের ইতিহাস অথবা অ্যাসপিরিন/অ্যান্টিকোয়াগুল্যান্ট ড্রাগ হিস্ট্রি রয়েছে।',
      clinical_danger: 'তীব্র গ্যাস্ট্রোইনটেস্টাইনাল রক্তক্ষরণ (GI Bleeding) বা হেমোরেজিক ঝুঁকি!',
      recommendation: 'ব্যথানাশক পরিবর্তন করে নিরাপদ প্যারাসিটামল (Tab. Napa 500mg) বিবেচনা করুন।',
    });
  }

  if (hasNsaid && hasCkd) {
    contradictions.push({
      severity: 'critical',
      medicine: 'ব্যথানাশক ওষুধ (NSAID)',
      issue: 'রোগীর ক্রনিক কিডনি ডিজিজ (CKD) রয়েছে।',
      clinical_danger: 'রেনাল পারফিউশন হ্রাস পেয়ে অ্যাকিউট কিডনি ইনজুরি (AKI) হওয়ার তীব্র সম্ভাবনা।',
      recommendation: 'NSAIDs সম্পূর্ণরূপে পরিহার করুন। ব্যথায় প্যারাসিটামল বা ট্রামাডল বিবেচনা করুন।',
    });
  }

  // Check B: Beta-Blocker in Bronchial Asthma
  const hasBetaBlocker = /\b(propranolol|indever|bisoprolol|bisocor|bislol|carvedilol|atenolol|metoprolol|labetalol|nebivolol)\b/i.test(medsText);
  const hasAsthma = /asthma|copd|wheez|শ্বাসকষ্ট|হাঁপানি/i.test(condText);

  if (hasBetaBlocker && hasAsthma) {
    contradictions.push({
      severity: 'critical',
      medicine: 'বিটা-ব্লকার (Beta-Blocker)',
      issue: 'রোগীর ব্রঙ্কিয়াল অ্যাজমা (Asthma / COPD) রয়েছে।',
      clinical_danger: 'ব্রঙ্কোস্পাজম সৃষ্টি হয়ে মারাত্মক শ্বাসকষ্ট ও রেসপিরেটরি ফেইলিওরের ঝুঁকি!',
      recommendation: 'বিটা-ব্লকার বন্ধ করে ক্যালসিয়াম চ্যানেল ব্লকার (যেমন: Tab. Amlodipine 5mg) বা ARB (Tab. Losartan 50mg) ব্যবহার করুন।',
    });
  }

  // Check C: Penicillin / Beta-lactam Allergy
  const hasPenicillinAllergy = allergies.some((a) => /penicillin|amoxicillin|ampicillin|fluclox|beta-lactam|পেনিসিলিন/i.test(a));
  const hasPenicillinOrCeph = /\b(amoxicillin|moxaclav|moxacil|flucloxacillin|flupen|tyclav|a-clav|cefixime|cef-3|kilmax|triocim|ceftriaxone|ceftron|cefuroxime|kilbac|curocef|furocef|cerox-a|fimoxyl)\b/i.test(medsText);

  if (hasPenicillinAllergy && hasPenicillinOrCeph) {
    contradictions.push({
      severity: 'critical',
      medicine: 'পেনিসিলিন/সেফালোস্পোরিন অ্যান্টিবায়োটিক',
      issue: 'রোগীর প্রোফাইলে পেনিসিলিন অ্যালার্জির ইতিহাস লিপিবদ্ধ রয়েছে।',
      clinical_danger: 'তীব্র অ্যানাফাইল্যাকটিক শক (Anaphylaxis) ও প্রাণহানির ঝুঁকি!',
      recommendation: 'বিকল্প হিসেবে Macrolide (যেমন: Tab. Azithromycin 500mg) বা Doxycycline প্রেসক্রাইব করুন।',
    });
  }

  // Check D: NSAID without Gastroprotection (PPI)
  const hasPpi = /\b(omeprazole|seclo|losectil|proceptin|esomeprazole|maxpro|sergel|nexum|pantoprazole|pantonix|trupan|rabeprazole|finix)\b/i.test(medsText);
  if (hasNsaid && !hasPpi && currentMeds.length > 0) {
    contradictions.push({
      severity: 'warning',
      medicine: 'গ্যাস্ট্রিক প্রটেকশন (PPI)',
      issue: 'ব্যথানাশক (NSAID) প্রেসক্রাইব করা হয়েছে কিন্তু কোনো PPI গ্যাস্ট্রিক প্রটেকশন দেওয়া হয়নি।',
      clinical_danger: 'তীব্র গ্যাস্ট্রিক ডিসপেপসিয়া, বুক জ্বালা ও আলসারেশনের সম্ভাবনা।',
      recommendation: 'খাবারের ২০ মিনিট পূর্বে Cap. Maxpro 20mg (1+0+1) প্রেসক্রিপশনে যুক্ত করুন।',
    });
  }

  // Check E: Pediatric safety (Fluoroquinolone under 18 years)
  const hasQuinolone = /\b(ciprofloxacin|ciprocin|neofloxin|levofloxacin|levostar|levomax|moxifloxacin|ofloxacin|norfloxacin|gatifloxacin|gemifloxacin)\b/i.test(medsText);
  if (hasQuinolone && patientAge < 18) {
    contradictions.push({
      severity: 'warning',
      medicine: 'ফ্লুরোকুইনোলোন (Ciprofloxacin / Levofloxacin)',
      issue: `রোগীর বয়স ${patientAge} বছর (১৮ বছরের নিচে)।`,
      clinical_danger: 'অপরিণত অস্থিসন্ধিতে তরুণাস্থির ক্ষতি (Cartilage toxicity / Arthropathy)-র ঝুঁকি।',
      recommendation: 'শিশু/কিশোরদের জন্য নিরাপদ অল্টারনেটিভ হিসেবে Cefixime বা Azithromycin অগ্রাধিকার দিন।',
    });
  }

  // Check F: Clopidogrel + Omeprazole/Esomeprazole reduced antiplatelet efficacy
  if (/\b(clopidogrel|anclog|plagrin|lopirel)\b/i.test(`${medsText} ${dhText}`) && /\b(omeprazole|seclo|esomeprazole|maxpro|sergel|nexum)\b/i.test(medsText)) {
    contradictions.push({
      severity: 'warning',
      medicine: 'Clopidogrel + Omeprazole/Esomeprazole',
      issue: 'CYP2C19 ইন্টারঅ্যাকশনের কারণে Clopidogrel-এর কার্যকারিতা কমে যেতে পারে।',
      clinical_danger: 'স্টেন্ট থ্রম্বোসিস বা কার্ডিওভাসকুলার ইভেন্টের ঝুঁকি।',
      recommendation: 'Omeprazole/Esomeprazole-এর বদলে Pantoprazole (Pantonix) বিবেচনা করুন।',
    });
  }

  const auditStatus: 'clean' | 'warnings_found' = contradictions.length > 0 ? 'warnings_found' : 'clean';
  let auditSummary = '';
  if (currentMeds.length === 0) {
    auditSummary = 'প্রেসক্রিপশনে এখনো কোনো ওষুধ যোগ করা হয়নি — অডিট প্রযোজ্য নয়।';
  } else if (contradictions.length > 0) {
    auditSummary = `⚠️ প্রাথমিক রুল-ভিত্তিক অডিটে ${contradictions.length}টি সম্ভাব্য ঝুঁকি শনাক্ত হয়েছে। চূড়ান্ত সিদ্ধান্তে চিকিৎসকের যাচাই আবশ্যক।`;
  } else {
    auditSummary = 'প্রাথমিক অ্যালার্জি ও প্রধান কন্ট্রাইন্ডিকেশন চেক সম্পন্ন (কোনো প্রধান অসঙ্গতি পাওয়া যায়নি; তবে পূর্ণাঙ্গ DDI, কিডনি/লিভার ডোজ ও গর্ভাবস্থা চিকিৎসককে যাচাই করতে হবে)।';
  }

  return { contradictions, auditStatus, auditSummary };
}
