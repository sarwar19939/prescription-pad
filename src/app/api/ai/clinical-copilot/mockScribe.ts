/**
 * Mock Ambient Scribe Handler for Offline Fallback & Testing.
 * Truthfully extracts only what was actually spoken in the transcript.
 * NEVER fabricates fake symptoms, history, or vitals if not present.
 */
import {
  extractComplaintsFromSpokenText,
  extractExaminationFromSpokenText,
  extractVitalsFromSpokenText,
} from '@/services/aiScribeService';
import type { ScribeExtractionResult } from '@/services/aiAudioScribeTypes';

export function mockAmbientScribe(payload: { transcript?: string }): ScribeExtractionResult {
  const rawText = String(payload?.transcript || '').trim();
  if (!rawText) {
    return {
      chief_complaints: [],
      vitals_mentioned: {},
      history_notes: [],
      examination_findings: '',
      advice: [],
      summary: '',
    };
  }

  const complaints = extractComplaintsFromSpokenText(rawText);
  const vitals = extractVitalsFromSpokenText(rawText) as Record<string, string>;
  const exam = extractExaminationFromSpokenText(rawText);

  return {
    chief_complaints: complaints,
    vitals_mentioned: vitals,
    history_notes: [],
    examination_findings: exam.join('. '),
    advice: [],
    summary: complaints.length > 0 ? `Offline extracted: ${complaints.join(', ')}.` : 'Transcript recorded (offline).',
    ai_provider: 'offline_rules',
  };
}
