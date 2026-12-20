/**
 * Multimodal Ambient AI Scribe Helper for Gemini (Audio + Text) & NVIDIA NIM (Text).
 * Extracts complete structured clinical documentation & full Bangladesh prescription
 * from recorded consultation audio (Bengali + English) or text transcripts.
 */
import type { ScribeExtractionResult } from '@/services/aiAudioScribeTypes';

const SYSTEM_INSTRUCTION = `You are an expert bilingual (Bengali + English) Ambient AI Medical Scribe & Clinical Prescriber for physicians in Bangladesh.
Listen carefully to the full consultation audio (doctor-patient conversation OR doctor's spoken case summary in Bengali, English, or Banglish) and extract EVERY clinical detail into structured JSON:

1. chief_complaints: Array of concise Medical English complaints with duration (e.g. "High-grade fever for 5 days", "Dry cough for 3 days"). Translate all spoken Bengali symptoms into standard Medical English.
2. vitals_mentioned: Extract BP (e.g. "110/70"), pulse (e.g. "84 bpm"), temp (e.g. "101°F"), weight (e.g. "65 kg"), spo2 (e.g. "98%"), fbs (fasting blood sugar, e.g. "19.7 mmol/L"), rbs (random blood sugar, e.g. "20-25 mmol/L") if mentioned.
3. chronic_conditions: Array of chronic illnesses mentioned (e.g. "Diabetes Mellitus (DM)", "Hypertension (HTN)", "Bronchial Asthma").
4. allergies: Array of drug/food allergies mentioned (e.g. "Penicillin Allergy").
5. drug_history: Array of prior or ongoing medicines taken by the patient BEFORE today's prescription (e.g. "Tab. Azithromycin (taken previously)", "Tab. Metformin 500mg (ongoing)").
6. history_notes: Array of relevant HPI, surgical, family, or social history notes in Medical English.
7. examination_findings: Physical examination findings (O/E) in Medical English (e.g. "Chest: Clear. Abdomen: Soft, non-tender.").
8. investigations_mentioned: Array of lab/imaging tests or oral test reports mentioned (e.g. "থাইরয়েড নরমাল" -> test_name: "Thyroid Function Test", result_summary: "Normal", is_normal: true; "টাইফয়েড TO 1:180, TH 1:360" -> test_name: "Widal Test (Typhoid)", result_summary: "TO 1:180, TH 1:360", extracted_metrics: {"TO": "1:180", "TH": "1:360"}, abnormality_flags: ["Widal Positive"], is_normal: false).
9. primary_diagnosis: Concise working/confirmed diagnosis in English if clinically evident or stated by the doctor (e.g. "Enteric Fever (Suspected)"). Leave empty string if unclear.
10. differential_diagnoses: Array of 1-3 concise differentials in English.
11. suggested_medicines: Array of rational evidence-based medicines for this case using authentic Bangladesh brands ONLY (Square, Beximco, Incepta, Radiant, Healthcare, Acme — NO Indian/foreign brands). Include ONLY appropriate medications matching the diagnosis/symptoms and avoiding patient allergies/redundant prior failed antibiotics. Format: { brand_name, generic_name, dosage_form ('Tab'|'Cap'|'Syr'|'Inj'|'Cream'|'Oint'|'Drop'|'Susp'|'Inhaler'), strength, schedule ('1+0+1', '1+1+1', etc.), meal_timing ('After Meal'|'Before Meal'|'With Meal'|'Anytime'), duration ('7 Days', '5 Days', etc.) }.
12. advice: Concise practical patient lifestyle/dietary advice in Bengali (2-4 short points).
13. follow_up_text: Follow-up guidance in Bengali if indicated (e.g. "৭ দিন পর" or "৫ দিন পর রিপোর্টসহ").
14. summary: 1-2 sentence clinical summary in English.
15. transcript: Brief clean English/Bengali summary transcript of what was spoken.

IMPORTANT: Fasting/Random blood sugar (খালি পেটে / খাওয়ার পরে সুগার) in mmol/L or mg/dL goes into vitals_mentioned.fbs / vitals_mentioned.rbs AND investigations_mentioned (NEVER into vitals_mentioned.weight!). For Insulin / LMWH / GLP-1 injections, keep clean dosage schedule like "10+0+6 IU" with meal_timing "Before Meal" (do NOT append "(SC)" inside schedule).
ONLY extract clinical facts genuinely present in the audio/text. Do NOT hallucinate vitals, lab numbers, or chronic illnesses that were not spoken. If examination_findings were not stated, return "".

Return STRICT JSON matching this exact shape:
{
  "chief_complaints": string[],
  "vitals_mentioned": { "bp"?: string, "pulse"?: string, "temp"?: string, "weight"?: string, "spo2"?: string, "fbs"?: string, "rbs"?: string },
  "chronic_conditions": string[],
  "allergies": string[],
  "drug_history": string[],
  "history_notes": string[],
  "examination_findings": string,
  "investigations_mentioned": [
    {
      "test_name": string,
      "result_summary": string,
      "extracted_metrics": Record<string, string>,
      "abnormality_flags": string[],
      "is_normal": boolean
    }
  ],
  "primary_diagnosis": string,
  "differential_diagnoses": string[],
  "suggested_medicines": [
    {
      "brand_name": string,
      "generic_name": string,
      "dosage_form": string,
      "strength": string,
      "schedule": string,
      "meal_timing": string,
      "duration": string
    }
  ],
  "advice": string[],
  "follow_up_text": string,
  "summary": string,
  "transcript": string
}`;

function parseJsonResponse(raw: string): ScribeExtractionResult {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim()) as ScribeExtractionResult;
    } catch {}
  }
  try {
    return JSON.parse(trimmed) as ScribeExtractionResult;
  } catch {}
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first !== -1 && last > first) {
    return JSON.parse(trimmed.slice(first, last + 1)) as ScribeExtractionResult;
  }
  throw new Error('AI response did not contain valid JSON');
}

export async function callGeminiAmbientScribe(
  apiKeyOrKeys: string | string[],
  payload: {
    transcript?: string;
    audioBase64?: string;
    audioMimeType?: string;
    patientContext?: { age?: number; gender?: string; chronic_conditions?: string[]; allergies?: string[] };
  },
  geminiModel: string,
): Promise<ScribeExtractionResult> {
  const hasAudio = Boolean(payload.audioBase64 && payload.audioMimeType);
  const contextText = `Patient Demographics: Age ${payload.patientContext?.age ?? 'Adult'}, Gender: ${payload.patientContext?.gender || 'Unknown'}, Known Chronic: ${payload.patientContext?.chronic_conditions?.join(', ') || 'None'}, Allergies: ${payload.patientContext?.allergies?.join(', ') || 'None'}.`;

  const parts: Array<Record<string, unknown>> = [];
  if (hasAudio && payload.audioBase64) {
    const cleanB64 = payload.audioBase64.replace(/^data:[^;]+;base64,/, '');
    parts.push({
      inlineData: {
        mimeType: payload.audioMimeType || 'audio/webm',
        data: cleanB64,
      },
    });
    parts.push({
      text: `${contextText}
Listen carefully to the entire consultation audio recording above. Extract all Chief Complaints, Vitals, Chronic History, Allergies, Drug History, Physical Exam (O/E), Investigations/Lab Results mentioned orally, Working Diagnosis, Rational Bangladesh Medicines, Advice, and Follow-up.${payload.transcript ? `\nReference notes: ${payload.transcript}` : ''}`,
    });
  } else {
    parts.push({
      text: `${contextText}
Consultation Transcript:
"""
${payload.transcript || ''}
"""
Extract all Chief Complaints, Vitals, Chronic History, Allergies, Drug History, Physical Exam (O/E), Investigations/Lab Results mentioned, Working Diagnosis, Rational Bangladesh Medicines, Advice, and Follow-up.`,
    });
  }

  // Prioritize newest verified Gemini Helium model for superior Bengali+English audio accuracy,
  // with fast fallbacks within Vercel's 60s serverless execution budget.
  const deprecated = new Set(['gemini-2.5-flash', 'gemini-2.5-flash-lite']);
  const rawModels = hasAudio
    ? ['gemini-helium', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest', geminiModel]
    : ['gemini-helium', geminiModel, 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest'];
  const candidates = Array.from(new Set(rawModels)).filter((m) => Boolean(m) && !deprecated.has(m));

  const apiKeys = Array.from(
    new Set((Array.isArray(apiKeyOrKeys) ? apiKeyOrKeys : [apiKeyOrKeys]).map((k) => (k || '').trim()).filter(Boolean)),
  );
  const deadline = Date.now() + 52000;

  let lastError: Error | null = null;
  for (const apiKey of apiKeys) {
    for (let i = 0; i < candidates.length; i++) {
      const remaining = deadline - Date.now();
      if (remaining < 3000) break;
      const model = candidates[i];
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const controller = new AbortController();
      const timeoutMs = Math.min(hasAudio ? (i === 0 ? 28000 : i === 1 ? 14000 : 10000) : 12000, remaining);
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(url, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
            generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
          }),
        });
        if (!res.ok) {
          if ([404, 429, 500, 502, 503, 504].includes(res.status)) {
            lastError = new Error(`Gemini model ${model} returned ${res.status}`);
            continue;
          }
          const errText = await res.text();
          lastError = new Error(`Gemini Scribe API error (${res.status}): ${errText.slice(0, 200)}`);
          if (res.status === 401 || res.status === 403 || res.status === 400) break;
          continue;
        }
        const json = await res.json();
        const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!text) {
          lastError = new Error(`Empty response from ${model}`);
          continue;
        }
        const parsed = parseJsonResponse(text);
        return { ...parsed, ai_model: model };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
      } finally {
        clearTimeout(timer);
      }
    }
  }

  throw lastError || new Error('Gemini Ambient Scribe failed');
}

export async function callNvidiaAmbientScribe(
  apiKey: string,
  payload: { transcript?: string; fallbackTranscript?: string; patientContext?: { age?: number; gender?: string } },
  model: string,
): Promise<ScribeExtractionResult> {
  const textToProcess = (payload.transcript || payload.fallbackTranscript || '').trim();
  if (!textToProcess) {
    throw new Error('Audio-only input requires Gemini multimodal model; no text fallback transcript available.');
  }

  const url = 'https://integrate.api.nvidia.com/v1/chat/completions';
  const prompt = `Doctor-Patient Consultation Transcript:
"""
${textToProcess}
"""
Patient: Age: ${payload.patientContext?.age || 'Adult'}, Gender: ${payload.patientContext?.gender || 'Unknown'}.
Extract full structured clinical documentation and rational Bangladesh prescription.`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: SYSTEM_INSTRUCTION },
          { role: 'user', content: prompt },
        ],
        temperature: 0.2,
        max_tokens: 2400,
      }),
    });
    if (!res.ok) throw new Error(`NVIDIA Scribe error: ${await res.text()}`);
    const json = await res.json();
    const raw = json.choices?.[0]?.message?.content?.trim() || '';
    return parseJsonResponse(raw);
  } finally {
    clearTimeout(timer);
  }
}
