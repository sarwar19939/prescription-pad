'use client';

/**
 * PrescriplyClinicalSidebar — Left Column of the Digital Prescription Pad (~33% width).
 * Orchestrates:
 * 1. C/C: 35+ Categorized Complaints & Ambient Voice Scribe
 * 2. History: 35+ Categorized Past Illness, Drug, Allergy, Social & Family History
 * 3. O/E: 40+ Physical Examination Presets, Vitals & 1-Click All-Normal
 * 4. Dx: 1-Click Common Diagnoses, 168+ Protocol Templates & Clinical Photo Vision
 * 5. Ix: 25+ 1-Click Investigations & AI OCR Lab Report Uploads
 */
import { useState } from 'react';
import { ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import { db } from '@/db/localDb';
import { TagInput } from '@/components/tag-input';
import type { Encounter, InvestigationReport, Patient } from '@/types/schema';
import { ClinicalCcSection } from './clinical-cc-section';
import { ClinicalDrugHistorySection } from './clinical-drug-history-section';
import { ClinicalHistorySection } from './clinical-history-section';
import { ClinicalOeSection } from './clinical-oe-section';
import { ClinicalInvestigationsSection } from './clinical-investigations-section';
import { ProtocolTemplatesDialog } from './protocol-templates-dialog';
import { ClinicalPhotoDialog } from './clinical-photo-dialog';

const COMMON_DIAGNOSIS_PRESETS = [
  'Dengue',
  'Diarrhea / GE',
  'PUD / GERD',
  'Hypertension',
  'Type 2 Diabetes',
  'Asthma / COPD',
  'UTI',
  'Common Cold / URTI',
  'Enteric (Typhoid)',
  'Scabies / Tinea',
  'Back Pain / Lumbago',
  'Anxiety / Tension',
];

export function PrescriplyClinicalSidebar({
  encounter,
  patient,
  reports = [],
}: {
  encounter: Encounter;
  patient: Patient;
  reports?: InvestigationReport[];
}) {
  const [showDxPresets, setShowDxPresets] = useState(false);

  const writeEncounterField = (patch: Partial<Encounter>) => {
    void db.encounters.update(encounter.id, {
      ...patch,
      updated_at: new Date().toISOString(),
      sync_status: 'pending',
    });
  };

  return (
    <div className="flex flex-col gap-5 text-xs">
      {/* 1. Chief Complaints (C/C) */}
      <ClinicalCcSection encounter={encounter} patient={patient} />

      {/* 2. Drug History */}
      <ClinicalDrugHistorySection encounter={encounter} patient={patient} />

      {/* 3. H/O & Allergies */}
      <ClinicalHistorySection patient={patient} encounter={encounter} />

      {/* 4. O/E & Vitals */}
      <ClinicalOeSection encounter={encounter} patient={patient} />

      {/* 5. Dx */}
      <div className="space-y-2 pt-2 border-t border-slate-200/80">
        <div className="flex items-center justify-between flex-wrap gap-1.5">
          <span className="font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-indigo-600" /> Dx
          </span>
          <div className="flex items-center flex-wrap gap-1">
            <ClinicalPhotoDialog encounter={encounter} patient={patient} />
            <ProtocolTemplatesDialog encounter={encounter} patient={patient} compact triggerLabel="Templates" />
            <button
              type="button"
              onClick={() => setShowDxPresets(!showDxPresets)}
              className="text-[10px] font-bold text-teal-800 bg-teal-50 hover:bg-teal-100 px-2 py-0.5 rounded border border-teal-200 flex items-center gap-0.5 transition-colors"
            >
              {showDxPresets ? <>Hide <ChevronUp className="h-3 w-3" /></> : <>+ Presets <ChevronDown className="h-3 w-3" /></>}
            </button>
          </div>
        </div>

        <TagInput
          value={encounter.diagnosis || []}
          onChange={(tags) => writeEncounterField({ diagnosis: tags })}
          placeholder="Diagnosis + Enter (e.g. Dengue, Scabies)"
        />

        {showDxPresets && (
          <div className="flex flex-wrap gap-1 p-2 rounded-xl bg-slate-50 border border-teal-200 animate-in fade-in duration-150">
            {COMMON_DIAGNOSIS_PRESETS.map((diag) => {
              const current = encounter.diagnosis || [];
              const has = current.some((d) => d.toLowerCase() === diag.toLowerCase());
              return (
                <button
                  key={diag}
                  type="button"
                  onClick={() =>
                    writeEncounterField({
                      diagnosis: has
                        ? current.filter((d) => d.toLowerCase() !== diag.toLowerCase())
                        : [...current, diag],
                    })
                  }
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold border transition-all ${
                    has
                      ? 'bg-teal-600 text-white border-teal-600'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-teal-400'
                  }`}
                >
                  {has ? '✓ ' : '+ '}
                  {diag}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 6. Investigations (Ix / পরীক্ষা-নিরীক্ষা ও রিপোর্ট আপলোড) */}
      <ClinicalInvestigationsSection
        patient={patient}
        encounter={encounter}
        reports={reports}
      />
    </div>
  );
}
