import { NextResponse } from 'next/server';
import { mockAmbientScribe } from './mockScribe';
import { callGeminiImageAnalysis, callNvidiaImageAnalysis } from './visionHelper';
import { callGeminiAmbientScribe, callNvidiaAmbientScribe } from './scribeHelper';
import {
  BD_CLINICAL_SYSTEM_INSTRUCTION,
  COPILOT_AUDIT_SYSTEM_INSTRUCTION,
  MEDICAL_INVESTIGATION_SYSTEM_INSTRUCTION,
} from './clinicalPrompts';
import {
  checkRateLimit,
  DEPRECATED_GEMINI_MODELS,
  requireAuthenticatedCaller,
  safeParseAiJson,
} from './routeHelpers';

export const maxDuration = 60;

type Action = 'analyze_lab' | 'suggest_track' | 'full_prescription' | 'analyze_image' | 'ambient_scribe';
const VALID_ACTIONS = new Set<Action>(['analyze_lab', 'suggest_track', 'full_prescription', 'analyze_image', 'ambient_scribe']);
const MAX_BODY_BYTES = 4_200_000;

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-flash-lite-latest';
const NVIDIA_BASE_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
const DEFAULT_NVIDIA_MODEL = process.env.NVIDIA_MODEL || 'nvidia/nemotron-3.5-lightning-30b-a3b';
const DEFAULT_NVIDIA_VISION_MODEL = process.env.NVIDIA_VISION_MODEL || 'nvidia/nemotron-3.5-super-vl-120b-a12b';

export async function POST(req: Request) {
  try {
    const auth = await requireAuthenticatedCaller(req);
    if (!auth.ok) return auth.response;

    const limited = checkRateLimit(auth.key);
    if (limited) return limited;

    const rawText = await req.text();
    if (rawText.length > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'Payload too large (max 4.2 MB).' }, { status: 413 });
    }

    let parsedBody: { action?: Action; payload?: Record<string, unknown> };
    try {
      parsedBody = JSON.parse(rawText) as { action?: Action; payload?: Record<string, unknown> };
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const action = parsedBody?.action;
    const payload = parsedBody?.payload && typeof parsedBody.payload === 'object' ? parsedBody.payload : null;
    if (!action || !VALID_ACTIONS.has(action) || !payload) {
      return NextResponse.json({ error: 'Invalid action or payload.' }, { status: 400 });
    }

    const payloadGeminiKey = typeof payload.geminiApiKey === 'string' ? payload.geminiApiKey.trim() : '';
    const geminiApiKeys = Array.from(new Set([payloadGeminiKey, (process.env.GEMINI_API_KEY || '').trim()].filter(Boolean)));
    const nvidiaApiKey =
      (typeof payload.nvidiaApiKey === 'string' ? payload.nvidiaApiKey.trim() : '') ||
      (process.env.NVIDIA_API_KEY || '').trim();

    let geminiErrorMsg = '';
    if (geminiApiKeys.length > 0) {
      try {
        if (action === 'analyze_lab') {
          return NextResponse.json({ ...(await callGeminiLabAnalysis(geminiApiKeys, payload)), ai_provider: 'gemini' });
        }
        if (action === 'suggest_track') {
          return NextResponse.json({ ...(await callGeminiSuggestTrack(geminiApiKeys, payload)), ai_provider: 'gemini' });
        }
        if (action === 'full_prescription') {
          return NextResponse.json({ ...(await callGeminiFullPrescription(geminiApiKeys, payload)), ai_provider: 'gemini' });
        }
        if (action === 'analyze_image') {
          return NextResponse.json({ ...(await callGeminiImageAnalysis(geminiApiKeys, payload, GEMINI_MODEL)), ai_provider: 'gemini' });
        }
        if (action === 'ambient_scribe') {
          return NextResponse.json({ ...(await callGeminiAmbientScribe(geminiApiKeys, payload, GEMINI_MODEL)), ai_provider: 'gemini' });
        }
      } catch (err) {
        geminiErrorMsg = err instanceof Error ? err.message : String(err);
        console.warn('Gemini error, failing over:', geminiErrorMsg);
      }
    }

    if (nvidiaApiKey) {
      try {
        if (action === 'analyze_lab') {
          return NextResponse.json({ ...(await callNvidiaLabAnalysis(nvidiaApiKey, payload)), ai_provider: 'nvidia_nim' });
        }
        if (action === 'suggest_track') {
          return NextResponse.json({ ...(await callNvidiaSuggestTrack(nvidiaApiKey, payload)), ai_provider: 'nvidia_nim' });
        }
        if (action === 'full_prescription') {
          return NextResponse.json({ ...(await callNvidiaFullPrescription(nvidiaApiKey, payload)), ai_provider: 'nvidia_nim' });
        }
        if (action === 'analyze_image') {
          return NextResponse.json({ ...(await callNvidiaImageAnalysis(nvidiaApiKey, payload)), ai_provider: 'nvidia_nim' });
        }
        if (action === 'ambient_scribe' && !payload.audioBase64) {
          return NextResponse.json({ ...(await callNvidiaAmbientScribe(nvidiaApiKey, payload, DEFAULT_NVIDIA_MODEL)), ai_provider: 'nvidia_nim' });
        }
      } catch (err) {
        console.warn('NVIDIA NIM error:', err instanceof Error ? err.message : err);
      }
    }

    // NEVER silently serve fabricated mock lab/ECG/prescription results as HTTP 200 OK!
    if (action === 'ambient_scribe') {
      const fbText = String(payload.transcript || payload.fallbackTranscript || '').trim();
      if (payload.audioBase64 || !fbText) {
        return NextResponse.json(
          { error: geminiErrorMsg || 'Cloud audio extraction unavailable. Please retry or save audio.' },
          { status: 502 },
        );
      }
      return NextResponse.json({ ...mockAmbientScribe({ transcript: fbText }), ai_provider: 'offline_rules' });
    }

    return NextResponse.json(
      { error: geminiErrorMsg || 'Cloud AI service temporarily unavailable. Please retry.' },
      { status: 502 },
    );
  } catch (error) {
    console.error('clinical-copilot error:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Internal AI service error.' }, { status: 500 });
  }
}

async function callNvidiaChat(apiKey: string, prompt: string, systemInstruction: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(NVIDIA_BASE_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: DEFAULT_NVIDIA_MODEL,
        messages: [{ role: 'system', content: systemInstruction }, { role: 'user', content: prompt }],
        temperature: 0.2,
        max_tokens: 1800,
      }),
    });
    if (!res.ok) throw new Error(`NVIDIA NIM returned ${res.status}`);
    const json = await res.json();
    const content = json.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) throw new Error('Empty NVIDIA NIM response');
    return safeParseAiJson(content);
  } finally {
    clearTimeout(timer);
  }
}

async function callNvidiaSuggestTrack(apiKey: string, context: Record<string, unknown>) {
  return callNvidiaChat(
    apiKey,
    `Analyze this patient clinical context and audit for errors using authentic Bangladesh brands:\n${JSON.stringify(context)}`,
    COPILOT_AUDIT_SYSTEM_INSTRUCTION,
  );
}

async function callNvidiaFullPrescription(apiKey: string, payload: Record<string, unknown>) {
  const vitals = (payload.vitals as Record<string, string>) || {};
  const allergies = Array.isArray(payload.allergies) ? payload.allergies.join(', ') : 'none';
  return callNvidiaChat(
    apiKey,
    `Confirmed Diagnosis: "${String(payload.diagnosis || '')}". Patient: ${String(payload.age ?? 'Adult')}yo ${String(payload.gender || '')}, weight: ${vitals.weight || 'unknown'}, allergies: ${allergies}. Return STRICT JSON prescription using BD brands ONLY.`,
    BD_CLINICAL_SYSTEM_INSTRUCTION,
  );
}

async function callNvidiaLabAnalysis(apiKey: string, payload: Record<string, unknown>) {
  const content = String(payload.content || '');
  const mimeType = String(payload.mimeType || '');
  if (content.startsWith('data:application/pdf') || mimeType === 'application/pdf') {
    throw new Error('PDF analysis requires Gemini multimodal model.');
  }
  const isImage = content.startsWith('data:image/') || mimeType.startsWith('image/');
  if (isImage) {
    const cleanB64 = content.replace(/^data:[^;]+;base64,/, '');
    const dataUrl = `data:${mimeType || 'image/jpeg'};base64,${cleanB64}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);
    try {
      const res = await fetch(NVIDIA_BASE_URL, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: DEFAULT_NVIDIA_VISION_MODEL,
          messages: [
            { role: 'system', content: MEDICAL_INVESTIGATION_SYSTEM_INSTRUCTION },
            { role: 'user', content: [{ type: 'text', text: `Analyze medical investigation image (${String(payload.testName || 'Report')}).` }, { type: 'image_url', image_url: { url: dataUrl } }] },
          ],
          temperature: 0.2,
          max_tokens: 1800,
        }),
      });
      if (!res.ok) throw new Error(`NVIDIA Vision returned ${res.status}`);
      const json = await res.json();
      const raw = json.choices?.[0]?.message?.content;
      if (typeof raw !== 'string' || !raw.trim()) throw new Error('Empty NVIDIA Vision response');
      return safeParseAiJson(raw);
    } finally {
      clearTimeout(timer);
    }
  }
  return callNvidiaChat(apiKey, `Analyze lab report (${String(payload.testName || 'Investigation')}):\n${content}`, MEDICAL_INVESTIGATION_SYSTEM_INSTRUCTION);
}

async function callGemini(apiKeys: string[], contents: Array<Record<string, unknown>>, systemInstruction: string) {
  const candidates = Array.from(
    new Set(['gemini-helium', GEMINI_MODEL, 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest']),
  ).filter((m) => Boolean(m) && !DEPRECATED_GEMINI_MODELS.has(m));
  const deadline = Date.now() + 45000;
  let lastError: Error | null = null;

  for (const apiKey of apiKeys) {
    for (let i = 0; i < candidates.length; i++) {
      const remaining = deadline - Date.now();
      if (remaining < 3000) break;
      const model = candidates[i];
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.min(i === 0 ? 22000 : 12000, remaining));
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            contents,
            systemInstruction: { parts: [{ text: systemInstruction }] },
            generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
          }),
        });
        if (!res.ok) {
          lastError = new Error(`Gemini (${model}) returned ${res.status}`);
          if (res.status === 400 || res.status === 401 || res.status === 403) break;
          continue;
        }
        const json = await res.json();
        const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!text) {
          lastError = new Error(`Empty response from ${model}`);
          continue;
        }
        return safeParseAiJson(text);
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
      } finally {
        clearTimeout(timer);
      }
    }
  }
  throw lastError || new Error('All Gemini models failed');
}

async function callGeminiLabAnalysis(apiKeys: string[], payload: Record<string, unknown>) {
  const content = String(payload.content || '');
  const mimeType = String(payload.mimeType || '');
  const isImage = content.startsWith('data:image/') || mimeType.startsWith('image/');
  const isPdf = content.startsWith('data:application/pdf') || mimeType === 'application/pdf';
  if (isImage || isPdf) {
    const cleanBase64 = content.replace(/^data:[^;]+;base64,/, '');
    const resolvedMime = isPdf ? 'application/pdf' : (mimeType || 'image/jpeg');
    return callGemini(
      apiKeys,
      [{ role: 'user', parts: [{ inlineData: { mimeType: resolvedMime, data: cleanBase64 } }, { text: `Analyze this medical investigation ${isPdf ? 'PDF' : 'image'} (${String(payload.testName || payload.fileName || 'Report')}). Provide full structured JSON.` }] }],
      MEDICAL_INVESTIGATION_SYSTEM_INSTRUCTION,
    );
  }
  return callGemini(
    apiKeys,
    [{ role: 'user', parts: [{ text: `Medical Report Data (${String(payload.testName || 'Investigation')}):\n${content}` }] }],
    MEDICAL_INVESTIGATION_SYSTEM_INSTRUCTION,
  );
}

async function callGeminiSuggestTrack(apiKeys: string[], context: Record<string, unknown>) {
  return callGemini(
    apiKeys,
    [{ role: 'user', parts: [{ text: `Patient Clinical Context:\n${JSON.stringify(context)}\nAudit for prescription errors and suggest BD-brand treatment.` }] }],
    COPILOT_AUDIT_SYSTEM_INSTRUCTION,
  );
}

async function callGeminiFullPrescription(apiKeys: string[], payload: Record<string, unknown>) {
  const vitals = (payload.vitals as Record<string, string>) || {};
  const allergies = Array.isArray(payload.allergies) ? payload.allergies.join(', ') : 'none';
  return callGemini(
    apiKeys,
    [{ role: 'user', parts: [{ text: `Confirmed Diagnosis: "${String(payload.diagnosis || '')}". Patient: ${String(payload.age ?? 'Adult')}yo ${String(payload.gender || '')}, weight: ${vitals.weight || 'unknown'}, allergies: ${allergies}. Generate complete BD-brand prescription JSON with Bengali advice.` }] }],
    BD_CLINICAL_SYSTEM_INSTRUCTION,
  );
}
