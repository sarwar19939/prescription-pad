/**
 * MedRecord — strict entity schema (source of truth for Dexie + Supabase).
 *
 * Every entity carries the sync/multi-tenancy base fields:
 *   - id: client-generated UUID v4 (crypto.randomUUID())
 *   - tenant_id: UUID — multi-tenancy isolation, required on EVERY table
 *   - created_at / updated_at: ISO 8601 strings
 *   - sync_status: 'synced' | 'pending' | 'failed'
 */

import type { Table } from 'dexie';

export type SyncStatus = 'synced' | 'pending' | 'failed';

/** Fields shared by every stored entity. */
export interface BaseRecord {
  id: UUID;
  tenant_id: UUID;
  created_at: string; // ISO 8601
  updated_at: string; // ISO 8601
  sync_status: SyncStatus;
}

/** RFC 4122 UUID v4, generated on the client via crypto.randomUUID(). */
export type UUID = string;

export type SubscriptionPlan = 'free' | 'pro' | 'enterprise';
export type DosageForm =
  | 'Tab'
  | 'Cap'
  | 'Syr'
  | 'Inj'
  | 'Oint'
  | 'Cream'
  | 'Gel'
  | 'Lotion'
  | 'Drop'
  | 'Sachet'
  | 'Inhaler'
  | 'Supp'
  | 'Pessary'
  | 'Susp'
  | 'Spray'
  | 'Solution'
  | string;
export type MealTiming = 'After Meal' | 'Before Meal' | 'With Meal' | 'Anytime' | string;
export type Gender = 'male' | 'female' | 'other';

export type PadLayoutStyle =
  | 'modern_teal'
  | 'classic_clinical'
  | 'executive_navy'
  | 'minimal_elegant'
  | 'emerald_health'
  | 'royal_purple'
  | 'rose_maroon';

export type HeaderAlignment = 'split' | 'centered' | 'left';
export type ColumnRatio = '25_75' | '30_70' | '35_65' | '40_60';
export type PadFontSize = 'compact' | 'standard' | 'large' | 'xl';
export type NameFontSize = 'normal' | 'large' | 'xl';
export type LogoSize = 'sm' | 'md' | 'lg' | 'xl';
export type LogoPosition = 'left' | 'center' | 'right';
export type WatermarkPlacement = 'full_page' | 'center' | 'rx_side' | 'clinical_side';
export type AgeUnit = 'years' | 'months' | 'days';
export type PaperSizePreset = 'a4' | 'a5' | 'letter' | 'custom';
export type DegreesDisplayMode = 'paragraph' | 'inline' | 'badges';

/** Clinical vitals captured at a visit. */
export interface Vitals {
  bp: string;
  pulse: string;
  temp: string;
  weight: string;
  spo2: string;
  rbs?: string;
  fbs?: string;
}

/* ------------------------------------------------------------------ */
/* Entities                                                            */
/* ------------------------------------------------------------------ */

/** The clinic/doctor tenant. */
export interface Tenant extends BaseRecord {
  clinic_name: string;
  doctor_name: string;
  degrees: string;
  specialty: string;
  phone: string;
  address: string;
  subscription_plan: SubscriptionPlan;
  paper_size_preset?: PaperSizePreset;
  custom_paper_width_mm?: number;
  custom_paper_height_mm?: number;
  print_margin_top_mm: number;
  print_margin_bottom_mm?: number;
  print_margin_left_mm: number;
  print_margin_right_mm?: number;
  /** Skip letterhead on print (for pre-printed stationery). */
  hide_header_for_print?: boolean;
  /** Skip signature & footer notes on print (for pre-printed stationery footer). */
  hide_footer_for_print?: boolean;
  reg_number?: string;
  ai_provider?: 'cloud' | 'local';
  ai_api_key?: string;
  nvidia_api_key?: string;
  ollama_base_url?: string;
  pad_layout_style?: PadLayoutStyle;
  header_alignment?: HeaderAlignment;
  column_ratio?: ColumnRatio;
  pad_font_size?: PadFontSize;
  doctor_name_size?: NameFontSize;
  clinic_name_size?: NameFontSize;
  degrees_display_mode?: DegreesDisplayMode;
  logo_url?: string;
  logo_size?: LogoSize;
  logo_position?: LogoPosition;
  logo_grayscale?: boolean;
  watermark_enabled?: boolean;
  watermark_type?: 'custom_image' | 'logo' | 'text';
  watermark_placement?: WatermarkPlacement;
  watermark_image_url?: string;
  watermark_text?: string;
  watermark_opacity?: number;
  watermark_color_mode?: 'color' | 'grayscale';
  watermark_color?: string;
  print_color_mode?: 'full_color' | 'monochrome';
  visiting_hours?: string;
  special_notes?: string;
}

/** A patient registered by a tenant. */
export interface Patient extends BaseRecord {
  patient_code: string;
  full_name: string;
  age: number; // in years (0 if infant/days/months)
  age_months?: number; // 0-11 months or total months
  age_days?: number; // days if newborn/pediatric
  age_unit?: AgeUnit; // 'years' | 'months' | 'days'
  gender: Gender;
  phone: string;
  blood_group: string;
  chronic_conditions: string[];
  allergies: string[];
  medical_surgical_history: string;
  address?: string;
  drug_history?: string[];
}

/** A clinical visit (encounter) for a patient. */
export interface Encounter extends BaseRecord {
  patient_id: UUID;
  visit_date: string; // ISO 8601
  chief_complaints: string[];
  vitals: Vitals;
  clinical_findings: string;
  diagnosis: string[];
  advice: string[];
  follow_up_date: string | null; // ISO 8601 date
  follow_up_text?: string | null; // e.g. '৭ দিন পর', '১ সপ্তাহ পর', '১ মাস পর'
  drug_history?: string[]; // Ongoing/past medication names
  ai_suggested_notes: string | null;
}

/** A step in a tapered or stepped dosage schedule (e.g. Week 1 high dose, Week 2 low dose). */
export interface TaperingStep {
  step: number; // 1, 2, 3...
  schedule: string; // e.g. '2+0+2'
  duration: string; // e.g. '7 Days'
  meal_timing?: MealTiming;
  note?: string; // e.g. '১ম সপ্তাহ', '২য় সপ্তাহে'
}

/** One medicine line on a prescription. */
export interface PrescriptionItem extends BaseRecord {
  encounter_id: UUID;
  patient_id: UUID;
  brand_name: string;
  generic_name: string;
  dosage_form: DosageForm;
  strength: string;
  schedule: string; // e.g. '1+0+1' or 'দিনে ২ বার'
  meal_timing?: MealTiming;
  duration: string; // e.g. '7 Days'
  special_instructions: string;
  route?: string; // e.g. 'আক্রান্ত স্থানে' | 'পায়ুপথে' | 'যোনিপথে' | 'শিরায় (IV)' | 'মাংসে (IM)' | 'চোখে' | 'কানে'
  tapering_steps?: TaperingStep[];
}

/** An uploaded lab/imaging report for a patient (optionally an encounter). */
export interface InvestigationReport extends BaseRecord {
  patient_id: UUID;
  encounter_id: UUID | null;
  test_name: string;
  report_date: string; // ISO 8601
  /** Raw report blob cached locally (never synced to SQL — files go to Storage). */
  local_file_blob?: Blob;
  cloud_file_url: string | null;
  extracted_metrics: Record<string, string | number>;
  abnormality_flags: string[];
  ai_summary: string | null;
}

/**
 * Global medicine reference catalog.
 * tenant_id is required per architecture rule #1 (multi-tenancy on every
 * table); the seeded master catalog lives under the default tenant and is
 * copied per-tenant when clinics go multi-tenant.
 */
export interface MedicineCatalog extends BaseRecord {
  brand_name: string;
  generic_name: string;
  dosage_form: DosageForm;
  strength: string;
  manufacturer: string;
  contraindications: string[];
}

export type AgeGroupCategory = 'infant' | 'child' | 'adolescent' | 'adult' | 'elderly' | 'all';

export interface TemplateMedicineItem {
  brand_name: string;
  generic_name: string;
  dosage_form: DosageForm | string;
  strength: string;
  schedule: string;
  meal_timing?: MealTiming | string;
  duration: string;
  special_instructions?: string;
  route?: string;
}

/** Doctor custom and customizable disease prescription template. */
export interface PrescriptionTemplate extends BaseRecord {
  title: string;
  title_bn: string;
  category: string; // System: Respiratory, GI, Fever, Cardio, Pediatrics, Dermatology, etc.
  disease_group: string; // e.g. Pneumonia, Fever, Diarrhea, Asthma, Dengue, PUD
  age_group: AgeGroupCategory;
  age_range_label?: string; // e.g. "১ - ৫ বছর"
  description?: string;
  description_bn?: string;
  diagnosis: string[];
  chief_complaints?: string[];
  medicines: TemplateMedicineItem[];
  advice: string[];
  investigations?: string[];
  is_custom?: boolean;
}

/* ------------------------------------------------------------------ */
/* Registry: map of Dexie table name -> entity record type             */
/* ------------------------------------------------------------------ */

export interface DbSchema {
  tenants: Tenant;
  patients: Patient;
  encounters: Encounter;
  prescription_items: PrescriptionItem;
  investigation_reports: InvestigationReport;
  medicine_catalog: MedicineCatalog;
  prescription_templates: PrescriptionTemplate;
}

/** Exposed for typing Dexie tables. */
export type AnyRecord =
  | Tenant
  | Patient
  | Encounter
  | PrescriptionItem
  | InvestigationReport
  | MedicineCatalog
  | PrescriptionTemplate;

export type { Table };
