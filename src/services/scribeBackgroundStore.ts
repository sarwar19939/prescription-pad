/**
 * Background Audio Scribe Job Store:
 * Runs audio extraction asynchronously after the doctor clicks "Done",
 * allowing them to continue using the prescription pad without blocking.
 */
import { processAudioConsultation } from './aiScribeService';
import { applyScribeToEncounter } from './scribeAutoApplyService';
import type { ScribeBackgroundJob } from './aiAudioScribeTypes';

const jobs = new Map<string, ScribeBackgroundJob>();
const runTokens = new Map<string, number>();
const listeners = new Set<() => void>();
let seq = 0;

function notify() {
  listeners.forEach((fn) => fn());
}

export function subscribeScribeJob(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getScribeJob(encounterId: string): ScribeBackgroundJob | undefined {
  return jobs.get(encounterId);
}

export function dismissScribeJob(encounterId: string): void {
  runTokens.set(encounterId, ++seq); // Cancel stale in-flight write
  const existing = jobs.get(encounterId);
  if (existing?.audioUrl) {
    try {
      URL.revokeObjectURL(existing.audioUrl);
    } catch {}
  }
  jobs.delete(encounterId);
  notify();
}

export function startBackgroundAudioExtraction(params: {
  encounterId: string;
  patientId: string;
  patientContext: { age: number; gender: string; chronic_conditions?: string[]; allergies?: string[] };
  audioBlob: Blob;
  audioFilename: string;
  durationLabel: string;
  fallbackTranscript: string;
}): void {
  const { encounterId, patientId, patientContext, audioBlob, audioFilename, durationLabel, fallbackTranscript } =
    params;

  const token = ++seq;
  runTokens.set(encounterId, token);

  const previous = jobs.get(encounterId);
  if (previous?.audioUrl) {
    try {
      URL.revokeObjectURL(previous.audioUrl);
    } catch {}
  }

  const audioUrl = URL.createObjectURL(audioBlob);
  jobs.set(encounterId, {
    encounterId,
    status: 'processing',
    durationLabel,
    audioUrl,
    audioFilename,
  });
  notify();

  void (async () => {
    try {
      const result = await processAudioConsultation(audioBlob, fallbackTranscript, patientContext);
      if (runTokens.get(encounterId) !== token) return;
      const { summary, undo } = await applyScribeToEncounter(encounterId, patientId, result);
      if (runTokens.get(encounterId) !== token) return;
      jobs.set(encounterId, {
        encounterId,
        status: 'done',
        durationLabel,
        audioUrl,
        audioFilename,
        result,
        summary,
        undo,
      });
    } catch (err) {
      if (runTokens.get(encounterId) !== token) return;
      jobs.set(encounterId, {
        encounterId,
        status: 'error',
        durationLabel,
        audioUrl,
        audioFilename,
        error: err instanceof Error ? err.message : String(err),
        retry: () => startBackgroundAudioExtraction(params),
      });
    } finally {
      if (runTokens.get(encounterId) === token) notify();
    }
  })();
}
