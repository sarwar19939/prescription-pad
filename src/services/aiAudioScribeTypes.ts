/**
 * Shared types for Multimodal Ambient Audio Scribe & Auto-Prescription Fill.
 */
import type { PrescriptionItem } from '@/types/schema';

export interface ScribeExtractedInvestigation {
  test_name: string;
  result_summary: string;
  extracted_metrics?: Record<string, string>;
  abnormality_flags?: string[];
  is_normal?: boolean;
}

export interface ScribeExtractionResult {
  chief_complaints: string[];
  vitals_mentioned: Record<string, string>;
  history_notes: string[];
  chronic_conditions?: string[];
  allergies?: string[];
  drug_history?: string[];
  examination_findings?: string;
  investigations_mentioned?: ScribeExtractedInvestigation[];
  differential_diagnoses?: string[];
  primary_diagnosis?: string;
  suggested_medicines?: Array<Partial<PrescriptionItem>>;
  advice: string[];
  follow_up_text?: string;
  summary: string;
  transcript?: string;
  ai_provider?: string;
  ai_model?: string;
}

export interface ScribeApplySummary {
  complaintsAdded: number;
  vitalsUpdated: number;
  drugHistoryAdded: number;
  historyAdded: number;
  labsAdded: number;
  diagnosesAdded: number;
  medicinesAdded: number;
  adviceAdded: number;
}

export interface ScribeBackgroundJob {
  encounterId: string;
  status: 'idle' | 'processing' | 'done' | 'error';
  durationLabel?: string;
  audioUrl?: string;
  audioFilename?: string;
  summary?: ScribeApplySummary;
  result?: ScribeExtractionResult;
  error?: string;
  undo?: () => Promise<void>;
  retry?: () => void;
}
