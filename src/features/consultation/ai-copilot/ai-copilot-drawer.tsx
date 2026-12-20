'use client';

/**
 * AI Clinical Co-Pilot Sidebar Drawer:
 * Integrates comprehensive clinical context (vitals, complaints, findings, labs, current meds)
 * and interactive clinical probing questions for personalized decision support.
 */
import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Loader2, ShieldAlert, Sparkles, Stethoscope } from 'lucide-react';

import { db } from '@/db/localDb';
import { generateUUID } from '@/lib/uuid';
import { cleanBrandName, normalizeDosageForm } from '@/lib/prescriptionFormatters';
import { detectMedicineCategory, getCategoryDosageProfile } from '@/services/medicineRouteService';
import { ensureTodayEncounter } from '../copy-rx';
import { suggestClinicalTrack, type AIProvider, type ClinicalTrackResult, type SuggestedMedication } from '@/services/aiClinicalCopilot';
import { applyFullPrescriptionToEncounter, generateFullPrescription, type FullPrescriptionPackage } from '@/services/aiPrescriptionService';
import type { Encounter, Patient } from '@/types/schema';
import { Button } from '@/components/ui/button';
import { SlideOverDrawer } from '@/components/ui/motion';
import { AICopilotResults } from './ai-copilot-results';
import { AIFullPrescriptionCard } from './ai-full-prescription-card';

interface AICopilotDrawerProps {
  patient: Patient;
  open: boolean;
  onClose: () => void;
  activeEncounter?: Encounter | null;
}

export function AICopilotDrawer({
  patient,
  open,
  onClose,
  activeEncounter,
}: AICopilotDrawerProps) {
  const [loading, setLoading] = useState(false);
  const [loadingAnswers, setLoadingAnswers] = useState(false);
  const [provider, setProvider] = useState<AIProvider>('cloud');
  const [results, setResults] = useState<ClinicalTrackResult | null>(null);
  const [doctorAnswers, setDoctorAnswers] = useState<Record<string, string>>({});
  const [addedMeds, setAddedMeds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  // Full prescription package state
  const [fullPackage, setFullPackage] = useState<FullPrescriptionPackage | null>(null);
  const [packageLoading, setPackageLoading] = useState(false);

  const pastEncounters = useLiveQuery(
    async () => (await db.encounters.where('patient_id').equals(patient.id).toArray()).filter((e) => e.id !== activeEncounter?.id),
    [patient.id, activeEncounter?.id],
  );
  const labReports = useLiveQuery(() => db.investigation_reports.where('patient_id').equals(patient.id).toArray(), [patient.id]);
  const currentRxItems = useLiveQuery(
    async () => (activeEncounter ? db.prescription_items.where('encounter_id').equals(activeEncounter.id).toArray() : []),
    [activeEncounter?.id],
  );
  const dexieReady = pastEncounters !== undefined && labReports !== undefined && currentRxItems !== undefined;
  const confirmedDiagnoses = activeEncounter?.diagnosis || [];
  const primaryDx = confirmedDiagnoses[0] || '';

  useEffect(() => {
    const t = setTimeout(() => {
      setDoctorAnswers({});
      setResults(null);
      setFullPackage(null);
      setAddedMeds(new Set());
      setError(null);
    }, 0);
    return () => clearTimeout(t);
  }, [activeEncounter?.id, patient.id]);

  const handleGenerateFullPackage = async (diag: string) => {
    setPackageLoading(true);
    setError(null);
    try {
      const pkg = await generateFullPrescription(diag, patient, activeEncounter?.vitals);
      setFullPackage(pkg);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPackageLoading(false);
    }
  };

  const handleConfirmDiagnosis = async (diag: string) => {
    const encounter = activeEncounter || (await ensureTodayEncounter(patient));
    const current = encounter.diagnosis || [];
    if (!current.includes(diag)) {
      await db.encounters.update(encounter.id, {
        diagnosis: [...current, diag], updated_at: new Date().toISOString(), sync_status: 'pending',
      });
    }
    await handleGenerateFullPackage(diag);
  };

  const handleRunAnalysis = async (answersOverride?: Record<string, string>) => {
    setLoading(true);
    setError(null);
    try {
      const complaints = activeEncounter?.chief_complaints || [];
      const vitals = (activeEncounter?.vitals || {}) as Record<string, string>;
      const combinedFindings = [activeEncounter?.clinical_findings, activeEncounter?.ai_suggested_notes].filter(Boolean).join('\n');
      const activeDiagnoses = confirmedDiagnoses;
      const currentMedicines = (currentRxItems || []).map((m) => `${m.brand_name} ${m.strength} (${m.generic_name}, ${m.schedule}, ${m.duration})`);
      const answers = answersOverride || doctorAnswers;

      const track = await suggestClinicalTrack(patient, pastEncounters || [], labReports || [], complaints, vitals, {
        clinicalFindings: combinedFindings,
        activeDiagnoses,
        currentMedicines,
        doctorAnswers: answers,
        provider,
      });
      setResults(track);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
      setLoadingAnswers(false);
    }
  };

  const runAnalysisRef = useRef(handleRunAnalysis);
  const genPackageRef = useRef(handleGenerateFullPackage);
  useEffect(() => {
    runAnalysisRef.current = handleRunAnalysis;
    genPackageRef.current = handleGenerateFullPackage;
  });

  useEffect(() => {
    if (open && dexieReady && !results && !loading) {
      const hasComplaints = (activeEncounter?.chief_complaints || []).length > 0;
      const hasDiagnoses = (activeEncounter?.diagnosis || []).length > 0;
      if (hasComplaints || hasDiagnoses) {
        const t = setTimeout(() => void runAnalysisRef.current(), 0);
        return () => clearTimeout(t);
      }
    }
  }, [open, dexieReady, activeEncounter?.id, activeEncounter?.chief_complaints, activeEncounter?.diagnosis, results, loading]);

  useEffect(() => {
    if (open && primaryDx && !fullPackage && !packageLoading) {
      const t = setTimeout(() => void genPackageRef.current(primaryDx), 0);
      return () => clearTimeout(t);
    }
  }, [open, primaryDx, activeEncounter?.id, fullPackage, packageLoading]);

  const handleAnswerChange = (qId: string, answer: string) => {
    setDoctorAnswers((prev) => ({ ...prev, [qId]: answer }));
  };

  const handleSubmitAnswers = async () => {
    setLoadingAnswers(true);
    await handleRunAnalysis(doctorAnswers);
  };

  const handleAddToRx = async (med: SuggestedMedication) => {
    try {
      const encounter = activeEncounter || (await ensureTodayEncounter(patient));
      const ts = new Date().toISOString();
      const rawBrand = med.suggested_brand || med.generic_name;
      const cleanBrand = cleanBrandName(rawBrand) || rawBrand;
      const cleanForm = normalizeDosageForm(med.dosage_form);
      const category = detectMedicineCategory(cleanForm, cleanBrand, med.generic_name);
      const profile = getCategoryDosageProfile(category, cleanBrand, med.generic_name);

      await db.prescription_items.add({
        id: generateUUID(),
        tenant_id: patient.tenant_id,
        patient_id: patient.id,
        encounter_id: encounter.id,
        brand_name: cleanBrand,
        generic_name: med.generic_name,
        dosage_form: cleanForm,
        strength: med.strength || 'Standard',
        schedule: med.schedule || profile.defaultSchedule || (profile.isTopical ? 'দিনে ২ বার' : '1+0+1'),
        meal_timing: profile.hideMealTiming ? undefined : (med.meal_timing || profile.defaultMealTiming || 'After Meal'),
        duration: med.duration || profile.defaultDuration || '7 Days',
        special_instructions: '',
        route: profile.defaultRoute || '',
        created_at: ts,
        updated_at: ts,
        sync_status: 'pending',
      });
      setAddedMeds((prev) => new Set(prev).add(med.generic_name));
    } catch (err) {
      alert(`Could not add medication: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleAddSelectedMeds = async (meds: SuggestedMedication[]) => {
    if (meds.length === 0) return;
    try {
      const encounter = activeEncounter || (await ensureTodayEncounter(patient));
      const ts = new Date().toISOString();
      const itemsToAdd = meds.map((med) => {
        const rawBrand = med.suggested_brand || med.generic_name;
        const cleanBrand = cleanBrandName(rawBrand) || rawBrand;
        const cleanForm = normalizeDosageForm(med.dosage_form);
        const category = detectMedicineCategory(cleanForm, cleanBrand, med.generic_name);
        const profile = getCategoryDosageProfile(category, cleanBrand, med.generic_name);

        return {
          id: generateUUID(),
          tenant_id: patient.tenant_id,
          patient_id: patient.id,
          encounter_id: encounter.id,
          brand_name: cleanBrand,
          generic_name: med.generic_name,
          dosage_form: cleanForm,
          strength: med.strength || 'Standard',
          schedule: med.schedule || profile.defaultSchedule || (profile.isTopical ? 'দিনে ২ বার' : '1+0+1'),
          meal_timing: profile.hideMealTiming ? undefined : (med.meal_timing || profile.defaultMealTiming || 'After Meal'),
          duration: med.duration || profile.defaultDuration || '7 Days',
          special_instructions: '',
          route: profile.defaultRoute || '',
          created_at: ts,
          updated_at: ts,
          sync_status: 'pending' as const,
        };
      });
      await db.prescription_items.bulkAdd(itemsToAdd);
      setAddedMeds((prev) => {
        const next = new Set(prev);
        meds.forEach((m) => next.add(m.generic_name));
        return next;
      });
    } catch (err) {
      alert(`Could not add medications: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleApplyFullPackage = async (pkg: FullPrescriptionPackage) => {
    const encounter = activeEncounter || (await ensureTodayEncounter(patient));
    const result = await applyFullPrescriptionToEncounter(encounter.id, pkg, patient);
    return result;
  };

  return (
    <SlideOverDrawer open={open} onClose={onClose} title="AI Clinical Decision Support" widthClass="max-w-xl">
      <div className="space-y-4 text-slate-800">
        {/* Full Prescription Preview Banner */}
        {confirmedDiagnoses.length > 0 && fullPackage && (
          <AIFullPrescriptionCard
            pkg={fullPackage}
            patient={patient}
            onApply={handleApplyFullPackage}
          />
        )}

        {/* Action Bar: Provider selector & Trigger */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3 pt-1">
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 text-xs">
            <button
              type="button"
              onClick={() => setProvider('cloud')}
              className={`rounded-lg px-3 py-1 font-semibold transition-all ${
                provider === 'cloud' ? 'bg-white text-indigo-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Cloud (Gemini)
            </button>
            <button
              type="button"
              onClick={() => setProvider('local')}
              className={`rounded-lg px-3 py-1 font-semibold transition-all ${
                provider === 'local' ? 'bg-white text-indigo-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Local (Ollama)
            </button>
          </div>

          <Button
            onClick={() => handleRunAnalysis()}
            disabled={loading}
            className="h-10 bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 text-white shadow-xs font-semibold text-xs rounded-xl"
          >
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <Sparkles className="h-3.5 w-3.5 mr-1.5" />}
            ডিফারেন্সিয়াল অ্যানালাইসিস
          </Button>
        </div>

        {error && (
          <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <div>
              <strong className="font-bold">Error running co-pilot:</strong>
              <p className="mt-1 leading-normal">{error}</p>
            </div>
          </div>
        )}

        {!results && !loading && !error && !fullPackage && (
          <div className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-slate-500 space-y-2">
            <Stethoscope className="mx-auto h-8 w-8 text-slate-300" />
            <p className="text-sm font-semibold text-slate-800">Ready to synthesize clinical records.</p>
            <p className="text-xs text-slate-500 leading-relaxed max-w-sm mx-auto">
              Click &quot;ডিফারেন্সিয়াল অ্যানালাইসিস&quot; to evaluate patient history, vitals, chronic conditions, and lab trends without transmitting PII.
            </p>
          </div>
        )}

        {results && (
          <AICopilotResults
            results={results}
            addedMeds={addedMeds}
            patient={patient}
            onAddToRx={handleAddToRx}
            onAddSelectedMeds={handleAddSelectedMeds}
            onConfirmDiagnosis={handleConfirmDiagnosis}
            fullPackage={fullPackage}
            onApplyFullPackage={handleApplyFullPackage}
            doctorAnswers={doctorAnswers}
            onAnswerChange={handleAnswerChange}
            onSubmitAnswers={handleSubmitAnswers}
            loadingAnswers={loadingAnswers}
          />
        )}
      </div>
    </SlideOverDrawer>
  );
}
