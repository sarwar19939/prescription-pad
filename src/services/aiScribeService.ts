/**
 * MedRecord — Ambient AI Clinical Scribe Service.
 * Analyzes conversational dialogue between doctor and patient,
 * extracting chief complaints, vitals, clinical history,
 * differential diagnoses, rational prescription package, and advice.
 * All chief complaints & history notes are standardized in professional Medical English.
 */
import type { Vitals } from '@/types/schema';
import { getActiveTenantAiConfig } from './auth';
import { getAiRequestHeaders } from './aiAuthHeader';
import type { ScribeExtractionResult } from './aiAudioScribeTypes';

export * from './aiAudioScribeTypes';

function bnToEnDigits(str: string): string {
  const bnDigits = '০১২৩৪৫৬৭৮৯';
  return str.replace(/[০-৯]/g, (d) => String(bnDigits.indexOf(d)));
}

/**
 * Instant local heuristic parser for vitals spoken in Bengali or English.
 */
export function extractVitalsFromSpokenText(rawText: string): Partial<Vitals> {
  const text = bnToEnDigits(rawText.toLowerCase());
  const vitals: Partial<Vitals> = {};

  // 1. Blood Pressure (e.g., BP 120/80, বিপি ১২০ বাই ৮০, প্রেসার 130-85)
  const bpMatch = text.match(/(?:bp|বিপি|প্রেসার|ব্লাড\s*প্রেসার)[:\s]*(\d{2,3})(?:\s*[\/\-]\s*|\s+(?:by|বাই)\s+)(\d{2,3})/i);
  if (bpMatch) {
    const s = parseInt(bpMatch[1], 10);
    const d = parseInt(bpMatch[2], 10);
    if (s >= 60 && s <= 260 && d >= 30 && d <= 160) {
      vitals.bp = `${s}/${d}`;
    }
  }

  // 2. Pulse (e.g., পালস ৭২, pulse 76)
  const pulseMatch = text.match(/(?:pulse|পালস|নাড়ি)[:\s]*(\d{2,3})/i);
  if (pulseMatch) {
    const p = parseInt(pulseMatch[1], 10);
    if (p >= 30 && p <= 240) vitals.pulse = `${p} bpm`;
  }

  // 3. Temperature — NEVER match "জ্বর ৩ দিন" as 3°C! Require physiological range or explicit unit.
  const tempMatch = text.match(/(?:temp|temperature|টেম্প|তাপমাত্রা)[:\s]*(\d{2,3}(?:\.\d+)?)\s*(°?[fc]|ডিগ্রি|fahrenheit|celsius)?/i)
    || text.match(/(?:জ্বর|fever)[:\s]*(?:আছে|ছিল|হচ্ছে)?\s*(9[5-9](?:\.\d+)?|10[0-8](?:\.\d+)?|3[5-9](?:\.\d+)?|4[0-2](?:\.\d+)?)\s*(°?[fc]|ডিগ্রি)?/i);
  if (tempMatch) {
    const val = parseFloat(tempMatch[1]);
    const unit = (tempMatch[2] || '').toLowerCase();
    if (unit.startsWith('c') || (val >= 35 && val <= 42.5)) {
      vitals.temp = `${Math.round((val * 9) / 5 + 32)}°F`;
    } else if (val >= 95 && val <= 108) {
      vitals.temp = `${val}°F`;
    }
  }

  // 4. Weight (e.g., ওজন ৬৫ কেজি, weight 70 kg, ওজন ৬০)
  const wtMatch = text.match(/(?:weight|ওজন|wt)[:\s]*(\d{1,3}(?:\.\d+)?)\s*(?:kg|কেজি)/i);
  if (wtMatch) {
    const wt = parseFloat(wtMatch[1]);
    if (wt >= 1 && wt <= 250) vitals.weight = `${wt} kg`;
  }

  // 5. SpO2 (e.g., অক্সিজেন ৯৮, saturation 97%, spo2 98)
  const spo2Match = text.match(/(?:spo2|অক্সিজেন|স্যাচুরেশন|saturation)[:\s]*(\d{2,3})/i);
  if (spo2Match) {
    const o2 = parseInt(spo2Match[1], 10);
    if (o2 >= 50 && o2 <= 100) vitals.spo2 = `${o2}%`;
  }

  return vitals;
}

function hasPositiveTerm(text: string, terms: string[]): boolean {
  return terms.some((term) => {
    const idx = text.indexOf(term);
    if (idx === -1) return false;
    const before = text.slice(Math.max(0, idx - 14), idx);
    const after = text.slice(idx + term.length, idx + term.length + 14);
    if (/\b(no|not|without|denies)\s*$/i.test(before) || /^\s*(নেই|নাই|না|ছাড়া|absent|nil)/i.test(after)) {
      return false;
    }
    return true;
  });
}

/**
 * Instant local heuristic parser for common complaints spoken in Bengali or English (negation-safe).
 */
export function extractComplaintsFromSpokenText(rawText: string): string[] {
  const text = rawText.toLowerCase();
  const complaints: string[] = [];

  if (hasPositiveTerm(text, ['জ্বর', 'fever', 'গা গরম'])) complaints.push('Fever');
  if (hasPositiveTerm(text, ['কাশি', 'cough'])) complaints.push('Cough');
  if (hasPositiveTerm(text, ['সর্দি', 'cold', 'নাক দিয়ে পানি', 'নাক বন্ধ'])) complaints.push('Runny nose / Coryza');
  if (hasPositiveTerm(text, ['গলা ব্যথা', 'গলা খুসখুস', 'sore throat'])) complaints.push('Sore throat');
  if (hasPositiveTerm(text, ['বুক জ্বালা', 'গ্যাস', 'অ্যাসিডিটি', 'ঢেকুর', 'heartburn', 'acidity'])) complaints.push('Epigastric burning / Dyspepsia');
  if (hasPositiveTerm(text, ['পেট ব্যথা', 'পেটে ব্যথা', 'abdominal pain', 'তলপেটে ব্যথা'])) complaints.push('Abdominal pain');
  if (hasPositiveTerm(text, ['বমি ভাব', 'বমি বমি', 'nausea'])) complaints.push('Nausea');
  else if (hasPositiveTerm(text, ['বমি', 'vomiting'])) complaints.push('Vomiting');
  if (hasPositiveTerm(text, ['পাতলা পায়খানা', 'ডায়রিয়া', 'লুজ মোশন', 'diarrhea'])) complaints.push('Loose watery stool (Diarrhea)');
  if (hasPositiveTerm(text, ['মাথা ব্যথা', 'headache'])) complaints.push('Headache');
  if (hasPositiveTerm(text, ['শ্বাসকষ্ট', 'দম বন্ধ', 'shortness of breath'])) complaints.push('Shortness of breath (Dyspnea)');
  if (hasPositiveTerm(text, ['গা-হাত-পা ব্যথা', 'শরীর ব্যথা', 'গা ব্যথা', 'body ache', 'myalgia'])) complaints.push('Generalized body ache / Myalgia');
  if (hasPositiveTerm(text, ['দুর্বলতা', 'ক্লান্তি', 'weakness', 'fatigue'])) complaints.push('Generalized weakness');
  if (hasPositiveTerm(text, ['অরুচি', 'ক্ষুধামন্দা', 'loss of appetite'])) complaints.push('Loss of appetite (Anorexia)');
  if (hasPositiveTerm(text, ['কোমর ব্যথা', 'back pain'])) complaints.push('Lower back pain');
  if (hasPositiveTerm(text, ['চুলকানি', 'rash', 'itching'])) complaints.push('Skin itching / Rash');

  return complaints;
}

export function extractExaminationFromSpokenText(rawText: string): string[] {
  const text = rawText.toLowerCase();
  const findings: string[] = [];

  if (text.includes('বুক ক্লিয়ার') || text.includes('chest clear') || text.includes('শ্বাস পরিষ্কার')) {
    findings.push('Chest: Clear with vesicular breath sounds');
  } else if (hasPositiveTerm(text, ['wheeze', 'হুইজ'])) {
    findings.push('Chest: Bilateral wheezing present');
  } else if (hasPositiveTerm(text, ['crepitation', 'রংকাই'])) {
    findings.push('Chest: Crepitations noted');
  }
  if (hasPositiveTerm(text, ['গলা লাল', 'গলা ফোলা', 'congested throat'])) {
    findings.push('Throat: Congested pharyngeal wall');
  }
  if (text.includes('পেট নরম') || text.includes('পেট সফট') || text.includes('abdomen soft')) {
    findings.push('Abdomen: Soft, non-tender, bowel sounds present');
  } else if (hasPositiveTerm(text, ['পেটে চাপ দিলে ব্যথা', 'tenderness'])) {
    findings.push('Abdomen: Mild localized tenderness');
  }
  if (text.includes('অ্যানিমিয়া নেই') || text.includes('রক্তশূন্যতা নেই')) findings.push('Anemia: Absent');
  if (text.includes('জন্ডিস নেই')) findings.push('Jaundice: Absent');
  if (text.includes('পা ফোলা নেই') || text.includes('ইডিমা নেই') || text.includes('no oedema') || text.includes('no edema')) {
    findings.push('Oedema: Nil');
  } else if (hasPositiveTerm(text, ['পা ফোলা', 'ইডিমা আছে'])) {
    findings.push('Oedema: Pedal oedema present');
  }
  if (text.includes('হার্ট সাউন্ড') || text.includes('heart sound')) {
    findings.push('Heart: S1, S2 audible, no murmurs');
  }

  return findings;
}

export async function processVoiceConsultation(
  transcript: string,
  patientContext?: { age: number; gender: string; chronic_conditions?: string[]; allergies?: string[] },
): Promise<ScribeExtractionResult> {
  const localVitals = extractVitalsFromSpokenText(transcript);
  const localExam = extractExaminationFromSpokenText(transcript);
  const localComplaints = extractComplaintsFromSpokenText(transcript);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const aiCfg = await getActiveTenantAiConfig();
    const headers = await getAiRequestHeaders();
    const res = await fetch('/api/ai/clinical-copilot', {
      method: 'POST',
      signal: controller.signal,
      headers,
      body: JSON.stringify({
        action: 'ambient_scribe',
        payload: {
          transcript,
          patientContext,
          geminiApiKey: aiCfg.ai_api_key,
          nvidiaApiKey: aiCfg.nvidia_api_key,
        },
      }),
    });

    if (res.ok) {
      const result = (await res.json()) as ScribeExtractionResult;
      // Trust cloud AI output; only fill missing values from negation-safe local parser
      if (result.ai_provider === 'offline_rules') {
        result.vitals_mentioned = { ...localVitals, ...(result.vitals_mentioned || {}) };
        if (!result.examination_findings && localExam.length > 0) result.examination_findings = localExam.join('. ');
        if ((!result.chief_complaints || result.chief_complaints.length === 0) && localComplaints.length > 0) {
          result.chief_complaints = localComplaints;
        }
      }
      return result;
    }
  } catch (netErr) {
    console.warn('AI fetch error, using instant local offline extractor:', netErr);
  } finally {
    clearTimeout(timer);
  }

  return {
    chief_complaints: localComplaints,
    vitals_mentioned: localVitals as Record<string, string>,
    history_notes: [],
    examination_findings: localExam.join('. '),
    advice: [],
    summary: localComplaints.length > 0 ? `Offline extracted: ${localComplaints.join(', ')}.` : '',
    ai_provider: 'offline_rules',
  };
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read audio blob'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Processes a full recorded/uploaded consultation audio file via Gemini Multimodal Audio API.
 * Falls back cleanly to offline text extraction when offline or if cloud audio fails.
 */
export async function processAudioConsultation(
  audioBlob: Blob,
  fallbackTranscript = '',
  patientContext?: { age: number; gender: string; chronic_conditions?: string[]; allergies?: string[] },
): Promise<ScribeExtractionResult> {
  const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
  if (isOffline) {
    if (fallbackTranscript.trim()) {
      return { ...(await processVoiceConsultation(fallbackTranscript, patientContext)), ai_provider: 'offline_rules' };
    }
    throw new Error('অফলাইন মোডে অডিও ফাইল বিশ্লেষণ করা যাচ্ছে না। অফলাইনে কথা বলার সময় টেক্সট ব্যাকআপ বা ম্যানুয়াল ইনপুট ব্যবহার করুন।');
  }

  // Vercel serverless request payload safety limit (~2.9 MiB raw -> <4.0 MB base64 JSON envelope)
  if (audioBlob.size > 2.9 * 1024 * 1024) {
    throw new Error('অডিও ফাইলটি ২.৯ মেগাবাইটের চেয়ে বড়। অনুগ্রহ করে ছোট অডিও বা ভয়েস-অপ্টিমাইজড রেকর্ডিং ব্যবহার করুন।');
  }

  const audioBase64 = await blobToBase64(audioBlob);
  const rawType = (audioBlob.type || '').split(';')[0].trim();
  const audioMimeType = rawType || 'audio/webm';
  const aiCfg = await getActiveTenantAiConfig();
  const headers = await getAiRequestHeaders();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 58000);
  let res: Response;
  try {
    res = await fetch('/api/ai/clinical-copilot', {
      method: 'POST',
      signal: controller.signal,
      headers,
      body: JSON.stringify({
        action: 'ambient_scribe',
        payload: {
          audioBase64,
          audioMimeType,
          transcript: fallbackTranscript.trim() || undefined,
          fallbackTranscript: fallbackTranscript.trim() || undefined,
          patientContext,
          geminiApiKey: aiCfg.ai_api_key,
          nvidiaApiKey: aiCfg.nvidia_api_key,
        },
      }),
    });
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    if (res.status === 401) {
      throw new Error('আপনার লগইন সেশন পাওয়া যায়নি বা মেয়াদ শেষ হয়েছে। অনুগ্রহ করে Sign Out করে আবার লগইন করুন। (অডিও সংরক্ষণ করতে "Save Audio" বাটনে ক্লিক করুন।)');
    }
    throw new Error(`Audio extraction failed (${res.status}): ${await res.text().catch(() => '')}`);
  }

  return (await res.json()) as ScribeExtractionResult;
}
