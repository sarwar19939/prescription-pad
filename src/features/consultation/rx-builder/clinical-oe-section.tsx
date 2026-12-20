'use client';

/**
 * ClinicalOeSection — 40+ Categorized Physical Examination (O/E) Presets & Vitals.
 * Includes 0ms Autocomplete Search, 1-Click "All Normal", opposing finding
 * auto-replacement, and real-time vitals analysis.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, RotateCcw, Sparkles, Stethoscope } from 'lucide-react';
import { db } from '@/db/localDb';
import { extractAiGeneratedFindings, stripAiGeneratedFindings } from '@/lib/prescriptionFormatters';
import { analyzeVitals } from '@/services/vitalsService';
import { getPatientAgeYears } from '@/services/dosingEngine';
import type { Encounter, Patient, Vitals as VitalsT } from '@/types/schema';
import { ALL_NORMAL_OE_TEXT, OE_CATEGORIES } from './clinical-presets';
import { ClinicalAutocompleteInput } from './clinical-autocomplete-input';
import { searchOeSuggestions } from '@/services/clinicalAutocompleteService';

const VITAL_FIELDS: Array<{ key: keyof VitalsT; label: string; unit: string; placeholder: string }> = [
  { key: 'bp', label: 'BP', unit: 'mmHg', placeholder: '120/80' },
  { key: 'pulse', label: 'Pulse', unit: 'bpm', placeholder: '78' },
  { key: 'temp', label: 'Temp', unit: '°F', placeholder: '98.6' },
  { key: 'spo2', label: 'SpO₂', unit: '%', placeholder: '98' },
  { key: 'weight', label: 'Wt', unit: 'kg', placeholder: '70' },
  { key: 'fbs', label: 'FBS', unit: 'mmol/L', placeholder: '5.6' },
  { key: 'rbs', label: 'RBS', unit: 'mmol/L', placeholder: '7.8' },
];

export const VITAL_PRESETS: Record<keyof VitalsT, Array<{ label: string; value: string }>> = {
  bp: [
    { label: '120/80 (Normal)', value: '120/80' },
    { label: '110/70', value: '110/70' },
    { label: '130/80', value: '130/80' },
    { label: '130/90', value: '130/90' },
    { label: '140/90 (HTN-1)', value: '140/90' },
    { label: '150/90', value: '150/90' },
    { label: '150/100 (HTN-2)', value: '150/100' },
    { label: '100/60 (Low)', value: '100/60' },
  ],
  pulse: [
    { label: '72 bpm', value: '72' },
    { label: '76 bpm', value: '76' },
    { label: '80 bpm', value: '80' },
    { label: '84 bpm', value: '84' },
    { label: '90 bpm', value: '90' },
    { label: '100 bpm', value: '100' },
  ],
  temp: [
    { label: '98.4°F (Normal)', value: '98.4' },
    { label: '99°F', value: '99' },
    { label: '100°F (Fever)', value: '100' },
    { label: '101°F', value: '101' },
    { label: '102°F (High)', value: '102' },
    { label: '103°F', value: '103' },
  ],
  spo2: [
    { label: '99%', value: '99' },
    { label: '98% (Normal)', value: '98' },
    { label: '97%', value: '97' },
    { label: '95%', value: '95' },
    { label: '92% (Low)', value: '92' },
  ],
  weight: [
    { label: '45 kg', value: '45' },
    { label: '50 kg', value: '50' },
    { label: '55 kg', value: '55' },
    { label: '60 kg', value: '60' },
    { label: '65 kg', value: '65' },
    { label: '70 kg', value: '70' },
    { label: '75 kg', value: '75' },
    { label: '80 kg', value: '80' },
  ],
  fbs: [
    { label: '5.2 (Normal)', value: '5.2 mmol/L' },
    { label: '6.1', value: '6.1 mmol/L' },
    { label: '7.5 (High)', value: '7.5 mmol/L' },
    { label: '10.0', value: '10.0 mmol/L' },
    { label: '12.5', value: '12.5 mmol/L' },
    { label: '15.0+', value: '15.0 mmol/L' },
  ],
  rbs: [
    { label: '6.5 (Normal)', value: '6.5 mmol/L' },
    { label: '8.2', value: '8.2 mmol/L' },
    { label: '11.5 (High)', value: '11.5 mmol/L' },
    { label: '14.0', value: '14.0 mmol/L' },
    { label: '18.0', value: '18.0 mmol/L' },
    { label: '22.0+', value: '22.0 mmol/L' },
  ],
};

export const TOP_OE_CHIPS = [
  'Chest: Clear', 'Throat: Congested', 'Abdomen: Soft', 'Heart: S1 S2 Normal',
  'Anemia: Nil', 'Jaundice: Absent', 'Oedema: Nil', 'Dehydration: None',
  'CNS: Conscious & Oriented', 'Epigastric Tenderness (+)', 'Wheezing Present (+)',
];

const OPPOSING_PAIRS: Array<[RegExp, RegExp]> = [
  [/anemia:\s*nil/i, /anemia|pallor/i], [/jaundice:\s*absent/i, /jaundice/i],
  [/oedema:\s*nil|edema:\s*nil/i, /oedema|edema|swelling/i], [/cyanosis:\s*absent/i, /cyanosis/i],
  [/dehydration:\s*none/i, /dehydration/i], [/chest:\s*clear|lungs:\s*clear/i, /rhonchi|crepitation|creps|wheez/i],
  [/abdomen:\s*soft/i, /tenderness|distended|guarding|rigidity/i], [/throat:\s*normal/i, /throat:\s*congested|tonsil/i],
  [/heart:\s*s1\s*\+?\s*s2/i, /murmur/i],
];

export function ClinicalOeSection({ encounter, patient }: { encounter: Encounter; patient?: Patient }) {
  const [showAllOe, setShowAllOe] = useState(false);
  const [showVitalPresets, setShowVitalPresets] = useState(false);
  const [selectedOeTab, setSelectedOeTab] = useState(0);
  const [oeSearchInput, setOeSearchInput] = useState('');
  const [activeVitalTab, setActiveVitalTab] = useState<keyof VitalsT>('bp');

  const [localVitals, setLocalVitals] = useState<VitalsT>({
    bp: encounter.vitals?.bp || '', pulse: encounter.vitals?.pulse || '',
    temp: encounter.vitals?.temp || '', weight: encounter.vitals?.weight || '',
    spo2: encounter.vitals?.spo2 || '', fbs: encounter.vitals?.fbs || '',
    rbs: encounter.vitals?.rbs || '',
  });
  const [localOe, setLocalOe] = useState<string>(encounter.clinical_findings || '');

  const vitalsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const oeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingVitalsRef = useRef<{ id: string; vitals: VitalsT } | null>(null);
  const pendingOeRef = useRef<{ id: string; text: string } | null>(null);
  const lastEncounterIdRef = useRef<string>(encounter.id);

  const flushPending = () => {
    if (vitalsTimer.current) {
      clearTimeout(vitalsTimer.current);
      vitalsTimer.current = null;
    }
    if (pendingVitalsRef.current) {
      const { id, vitals } = pendingVitalsRef.current;
      pendingVitalsRef.current = null;
      void db.encounters.update(id, {
        vitals, updated_at: new Date().toISOString(), sync_status: 'pending',
      });
    }
    if (oeTimer.current) {
      clearTimeout(oeTimer.current);
      oeTimer.current = null;
    }
    if (pendingOeRef.current) {
      const { id, text } = pendingOeRef.current;
      pendingOeRef.current = null;
      void db.encounters.update(id, {
        clinical_findings: text, updated_at: new Date().toISOString(), sync_status: 'pending',
      });
    }
  };

  useEffect(() => () => flushPending(), []);

  useEffect(() => {
    const switched = lastEncounterIdRef.current !== encounter.id;
    if (switched) {
      flushPending();
      lastEncounterIdRef.current = encounter.id;
    }
    if (switched || !pendingVitalsRef.current) {
      setLocalVitals({
        bp: encounter.vitals?.bp || '', pulse: encounter.vitals?.pulse || '',
        temp: encounter.vitals?.temp || '', weight: encounter.vitals?.weight || '',
        spo2: encounter.vitals?.spo2 || '', fbs: encounter.vitals?.fbs || '',
        rbs: encounter.vitals?.rbs || '',
      });
    }
  }, [encounter.id, encounter.vitals]);

  useEffect(() => {
    const raw = encounter.clinical_findings || '';
    const clean = stripAiGeneratedFindings(raw);
    const aiExtracted = extractAiGeneratedFindings(raw);
    if (aiExtracted && !encounter.ai_suggested_notes?.includes(aiExtracted)) {
      const mergedAi = [encounter.ai_suggested_notes, aiExtracted].filter(Boolean).join('\n');
      void db.encounters.update(encounter.id, {
        clinical_findings: clean,
        ai_suggested_notes: mergedAi,
        updated_at: new Date().toISOString(),
        sync_status: 'pending',
      });
    }
    if (!pendingOeRef.current) {
      setLocalOe(clean);
    }
  }, [encounter.id, encounter.clinical_findings, encounter.ai_suggested_notes]);

  const saveVitalsDebounced = (nextVitals: VitalsT) => {
    pendingVitalsRef.current = { id: encounter.id, vitals: nextVitals };
    if (vitalsTimer.current) clearTimeout(vitalsTimer.current);
    vitalsTimer.current = setTimeout(() => {
      vitalsTimer.current = null;
      if (pendingVitalsRef.current) {
        const { id, vitals } = pendingVitalsRef.current;
        pendingVitalsRef.current = null;
        void db.encounters.update(id, {
          vitals, updated_at: new Date().toISOString(), sync_status: 'pending',
        });
      }
    }, 350);
  };

  const saveOeDebounced = (val: string) => {
    pendingOeRef.current = { id: encounter.id, text: val };
    if (oeTimer.current) clearTimeout(oeTimer.current);
    oeTimer.current = setTimeout(() => {
      oeTimer.current = null;
      if (pendingOeRef.current) {
        const { id, text } = pendingOeRef.current;
        pendingOeRef.current = null;
        void db.encounters.update(id, {
          clinical_findings: text, updated_at: new Date().toISOString(), sync_status: 'pending',
        });
      }
    }, 350);
  };

  const setVital = (key: keyof VitalsT, val: string) => {
    setLocalVitals((prev) => {
      const next = { ...prev, [key]: val };
      saveVitalsDebounced(next);
      return next;
    });
  };

  const getOeItems = (raw: string): string[] => raw.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);

  const isOeActive = (preset: string): boolean => {
    const p = preset.toLowerCase().trim();
    return getOeItems(localOe).some((item) => {
      const it = item.toLowerCase();
      return it === p || it.includes(p) || p.includes(it);
    });
  };

  const toggleOePreset = (preset: string) => {
    const pTrim = preset.trim();
    const pLower = pTrim.toLowerCase();
    const currentItems = getOeItems(localOe);

    const existingIdx = currentItems.findIndex((it) => {
      const itL = it.toLowerCase();
      return itL === pLower || itL.includes(pLower) || pLower.includes(itL);
    });

    if (existingIdx >= 0) {
      const updated = currentItems.filter((_, idx) => idx !== existingIdx);
      const nextStr = updated.join(', ');
      setLocalOe(nextStr);
      saveOeDebounced(nextStr);
      return;
    }

    let filtered = [...currentItems];
    for (const [patternA, patternB] of OPPOSING_PAIRS) {
      if (patternA.test(pTrim)) filtered = filtered.filter((it) => !patternB.test(it));
      else if (patternB.test(pTrim)) filtered = filtered.filter((it) => !patternA.test(it));
    }

    filtered.push(pTrim);
    const nextStr = filtered.join(', ');
    setLocalOe(nextStr);
    saveOeDebounced(nextStr);
  };

  const applyAllNormal = () => {
    const curItems = getOeItems(localOe);
    const normalItems = getOeItems(ALL_NORMAL_OE_TEXT);
    const merged = [...curItems];
    for (const norm of normalItems) {
      if (!merged.some((it) => it.toLowerCase() === norm.toLowerCase())) merged.push(norm);
    }
    const next = merged.join(', ');
    setLocalOe(next);
    saveOeDebounced(next);
  };

  const vitalAnalysis = useMemo(
    () => analyzeVitals(localVitals, patient ? getPatientAgeYears(patient) : undefined),
    [localVitals, patient],
  );
  const cell = 'h-8 w-full rounded-lg border border-slate-300 px-2 text-xs font-mono font-bold text-slate-900 outline-none focus:border-teal-600 focus:ring-1 focus:ring-teal-500/30';

  return (
    <div className="space-y-2.5 pt-2 border-t border-slate-200/80">
      <div className="flex items-center justify-between">
        <span className="font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5 text-xs">
          <Stethoscope className="h-3.5 w-3.5 text-teal-600" />
          O/E &amp; Vitals
        </span>
        <div className="flex items-center gap-1">
          {localOe.trim() && (
            <button
              type="button"
              onClick={() => { setLocalOe(''); saveOeDebounced(''); }}
              className="text-[10px] font-semibold text-slate-500 hover:text-rose-600 bg-slate-100 hover:bg-rose-50 px-1.5 py-0.5 rounded border border-slate-200 flex items-center gap-0.5 transition-colors"
            >
              <RotateCcw className="h-2.5 w-2.5" /> Clear
            </button>
          )}
          <button type="button" onClick={applyAllNormal} className="text-[10px] font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded-md flex items-center gap-1 transition-colors shadow-2xs">
            <Sparkles className="h-3 w-3 text-emerald-600" /> All Normal
          </button>
          <button type="button" onClick={() => setShowAllOe(!showAllOe)} className="text-[10px] font-bold text-teal-800 bg-teal-50 hover:bg-teal-100 px-2 py-0.5 rounded border border-teal-200 flex items-center gap-0.5 transition-colors">
            {showAllOe ? <>Hide <ChevronUp className="h-3 w-3" /></> : <>+ Presets <ChevronDown className="h-3 w-3" /></>}
          </button>
        </div>
      </div>

      {/* Vitals Grid with Free-Text Typing */}
      <div className="grid grid-cols-4 gap-1.5">
        {VITAL_FIELDS.map((f) => (
          <label
            key={f.key}
            className={`grid gap-0.5 text-[10px] font-semibold text-slate-600 ${
              f.key === 'bp' ? 'col-span-2' : ''
            }`}
          >
            <span className="flex items-center justify-between">
              <span
                className="cursor-pointer hover:text-teal-700"
                onClick={() => {
                  setActiveVitalTab(f.key);
                  setShowVitalPresets(true);
                }}
              >
                {f.label}
              </span>
              <span className="font-normal text-slate-400 text-[9px]">{f.unit}</span>
            </span>
            <input
              type="text"
              value={localVitals[f.key] || ''}
              onChange={(e) => setVital(f.key, e.target.value)}
              onFocus={() => setActiveVitalTab(f.key)}
              placeholder={f.placeholder}
              className={`${cell} ${activeVitalTab === f.key && showVitalPresets ? 'border-teal-600 ring-1 ring-teal-500/30' : ''}`}
            />
          </label>
        ))}
      </div>

      {/* Collapsible Vitals 1-Click Presets */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setShowVitalPresets(!showVitalPresets)}
          className="text-[10px] font-semibold text-slate-500 hover:text-teal-700 flex items-center gap-0.5"
        >
          {showVitalPresets ? <>Hide Vital Presets <ChevronUp className="h-3 w-3" /></> : <>+ Vital Presets <ChevronDown className="h-3 w-3" /></>}
        </button>
      </div>

      {showVitalPresets && (
        <div className="rounded-lg bg-slate-50/90 border border-slate-200 p-2 space-y-1.5 text-xs animate-in fade-in duration-100">
          <div className="flex items-center gap-1 flex-wrap">
            {(['bp', 'pulse', 'temp', 'spo2', 'weight', 'fbs', 'rbs'] as Array<keyof VitalsT>).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setActiveVitalTab(k)}
                className={`text-[10px] font-bold px-1.5 py-0.5 rounded transition-all ${
                  activeVitalTab === k
                    ? 'bg-teal-700 text-white shadow-2xs'
                    : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                }`}
              >
                {k === 'bp' ? 'BP' : k === 'pulse' ? 'Pulse' : k === 'temp' ? 'Temp' : k === 'spo2' ? 'SpO₂' : k === 'weight' ? 'Weight' : k === 'fbs' ? 'FBS' : 'RBS'}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1 pt-0.5">
            {VITAL_PRESETS[activeVitalTab].map((p) => {
              const isCurrent = localVitals[activeVitalTab] === p.value;
              return (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => setVital(activeVitalTab, p.value)}
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border transition-all ${
                    isCurrent
                      ? 'bg-teal-800 text-white border-teal-800 font-bold shadow-2xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-teal-500 hover:bg-teal-50'
                  }`}
                >
                  {isCurrent ? '✓ ' : ''}{p.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {vitalAnalysis.alerts.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {vitalAnalysis.alerts.map((a, i) => (
            <span key={i} className="rounded bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-bold px-1.5 py-0.5">
              {a.badge}
            </span>
          ))}
        </div>
      )}

      {/* 0ms Autocomplete Search Input for O/E Findings */}
      <div className="flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-2.5 py-1 focus-within:border-teal-600 focus-within:ring-2 focus-within:ring-teal-500/20">
        <ClinicalAutocompleteInput
          value={oeSearchInput}
          onChange={setOeSearchInput}
          onSelect={(item) => {
            toggleOePreset(item.text);
            setOeSearchInput('');
          }}
          onSubmitFreeText={(text) => {
            toggleOePreset(text);
            setOeSearchInput('');
          }}
          searchFn={searchOeSuggestions}
          placeholder="Search O/E findings..."
        />
      </div>

      {/* Collapsible O/E Presets Drawer (Hidden by default to keep UI clean and noise-free) */}
      {showAllOe && (
        <div className="rounded-xl border border-teal-200 bg-slate-50/80 p-2.5 space-y-2 text-xs animate-in fade-in duration-150">
          <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 pb-1.5">
            {TOP_OE_CHIPS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => toggleOePreset(p)}
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold border transition-all ${
                  isOeActive(p) ? 'bg-teal-700 text-white border-teal-700 font-bold shadow-2xs' : 'bg-white hover:bg-teal-50 hover:border-teal-300 border-slate-200 text-slate-700'
                }`}
              >
                {isOeActive(p) ? '✓ ' : '+ '}{p}
              </button>
            ))}
          </div>

          <div className="flex gap-1 border-b border-slate-200 pb-1.5">
            {OE_CATEGORIES.map((cat, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setSelectedOeTab(idx)}
                className={`rounded px-2 py-0.5 text-[10px] font-bold transition-all ${
                  selectedOeTab === idx ? 'bg-teal-700 text-white shadow-2xs' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                }`}
              >
                {cat.title.split(' ')[0]}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1">
            {OE_CATEGORIES[selectedOeTab].items.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => toggleOePreset(p)}
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold border transition-all ${
                  isOeActive(p) ? 'bg-teal-700 text-white border-teal-700 font-bold shadow-2xs' : 'bg-white text-slate-700 border-slate-200 hover:border-teal-500 hover:bg-teal-50'
                }`}
              >
                {isOeActive(p) ? '✓ ' : '+ '}{p}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Controlled O/E Textarea */}
      <textarea
        className="min-h-[58px] w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-800 outline-none focus:border-teal-600 focus:ring-1 focus:ring-teal-500/30 font-medium placeholder:text-slate-400"
        placeholder="O/E notes: Chest clear, Throat congested, Abdomen soft..."
        value={localOe}
        onChange={(e) => {
          setLocalOe(e.target.value);
          saveOeDebounced(e.target.value);
        }}
      />
    </div>
  );
}
