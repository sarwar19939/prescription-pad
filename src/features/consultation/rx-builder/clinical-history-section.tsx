'use client';

/**
 * ClinicalHistorySection — Categorized Clinical History & 0ms Autocomplete Search.
 * Manages Past Medical Illness, Drug History, Allergies, Personal Habits,
 * Family History, and Gynae/Obstetric records with instant 0ms Dexie updates.
 */
import { useState } from 'react';
import { ChevronDown, ChevronUp, Clock, History, ShieldAlert, X } from 'lucide-react';
import { db } from '@/db/localDb';
import type { Encounter, Patient } from '@/types/schema';
import { HISTORY_CATEGORIES } from './clinical-presets';
import { HistoryModifierPanel } from './history-modifier-panel';
import { ClinicalAutocompleteInput } from './clinical-autocomplete-input';
import {
  searchHistorySuggestions,
  type ClinicalSuggestionItem,
} from '@/services/clinicalAutocompleteService';

const TOP_HISTORY_ITEMS = [
  { type: 'chronic', label: 'Diabetes (DM)' }, { type: 'chronic', label: 'Hypertension (HTN)' },
  { type: 'chronic', label: 'Bronchial Asthma' }, { type: 'chronic', label: 'IHD (Heart Disease)' },
  { type: 'chronic', label: 'CKD (Kidney Disease)' }, { type: 'allergy', label: 'NKDA (অ্যালার্জি নেই)' },
  { type: 'allergy', label: 'Penicillin Allergy' }, { type: 'social', label: 'Non-smoker' },
  { type: 'social', label: 'Smoker' }, { type: 'social', label: 'Betel Nut / Zarda' },
  { type: 'drug', label: 'On Antihypertensive' }, { type: 'drug', label: 'On OAD / Insulin' },
];

export function ClinicalHistorySection({
  patient,
}: {
  patient: Patient;
  encounter?: Encounter;
}) {
  const [showAllCategories, setShowAllCategories] = useState(false);
  const [selectedTab, setSelectedTab] = useState<number>(0);
  const [searchInput, setSearchInput] = useState('');

  // Active chronic condition being modified for duration/status
  const [activeChronicModifier, setActiveChronicModifier] = useState<{
    conditionName: string;
    existingText: string;
    index?: number;
  } | null>(null);

  const allergies = patient.allergies || [];
  const chronic = patient.chronic_conditions || [];
  const surgicalHistory = patient.medical_surgical_history || '';

  const updatePatient = async (patch: Partial<Patient>) => {
    await db.patients.update(patient.id, {
      ...patch,
      updated_at: new Date().toISOString(),
      sync_status: 'pending',
    });
  };

  const toggleAllergy = async (allergyName: string) => {
    const updated = allergies.includes(allergyName) ? allergies.filter((a) => a !== allergyName) : [...allergies, allergyName];
    await updatePatient({ allergies: updated });
  };

  const toggleChronic = async (conditionName: string) => {
    const base = conditionName.toLowerCase().split(/[\s(/]+/)[0];
    const existingIdx = chronic.findIndex((c) => c.toLowerCase().includes(base));
    if (existingIdx >= 0) {
      setActiveChronicModifier({ conditionName, existingText: chronic[existingIdx], index: existingIdx });
    } else {
      const updated = [...chronic, conditionName];
      await updatePatient({ chronic_conditions: updated });
      setActiveChronicModifier({ conditionName, existingText: conditionName, index: updated.length - 1 });
    }
  };

  const handleApplyChronicModifier = async (formattedText: string) => {
    if (!activeChronicModifier) return;
    const { index, conditionName } = activeChronicModifier;
    let next: string[];
    if (typeof index === 'number' && index >= 0 && index < chronic.length) {
      next = [...chronic];
      next[index] = formattedText;
    } else {
      const base = conditionName.toLowerCase().split(/[\s(/]+/)[0];
      const existingIdx = chronic.findIndex((c) => c.toLowerCase().includes(base));
      next = existingIdx >= 0 ? chronic.map((item, i) => (i === existingIdx ? formattedText : item)) : [...chronic, formattedText];
    }
    await updatePatient({ chronic_conditions: next });
    setActiveChronicModifier({ ...activeChronicModifier, existingText: formattedText });
  };

  const handleRemoveChronic = async () => {
    if (!activeChronicModifier) return;
    const { index, conditionName } = activeChronicModifier;
    const next = typeof index === 'number' && index >= 0 && index < chronic.length
      ? chronic.filter((_, i) => i !== index)
      : chronic.filter((c) => !c.toLowerCase().includes(conditionName.toLowerCase().split(/[\s(/]+/)[0]));
    await updatePatient({ chronic_conditions: next });
    setActiveChronicModifier(null);
  };

  const toggleGeneralHistory = async (historyNote: string) => {
    const cur = surgicalHistory.trim();
    const updated = cur.includes(historyNote)
      ? cur.split(/[,;]\s*/).filter((item) => item.toLowerCase() !== historyNote.toLowerCase()).join(', ')
      : cur ? `${cur}, ${historyNote}` : historyNote;
    await updatePatient({ medical_surgical_history: updated });
  };

  const handleChipClick = (type: string, item: string) => {
    if (type === 'allergy') void toggleAllergy(item);
    else if (type === 'chronic' || type === 'gynae') void toggleChronic(item);
    else void toggleGeneralHistory(item);
  };

  const handleSelectHistorySuggestion = (item: ClinicalSuggestionItem) => {
    const label = item.text;
    if (item.type === 'allergy') {
      void toggleAllergy(label);
    } else if (item.type === 'chronic' || item.type === 'gynae' || item.hasQualifier) {
      void toggleChronic(label);
    } else {
      void toggleGeneralHistory(label);
    }
    setSearchInput('');
  };

  const handleAddFreeHistory = (text: string) => {
    void toggleGeneralHistory(text);
    setSearchInput('');
  };

  const isSelected = (type: string, item: string) => {
    if (type === 'allergy') return allergies.includes(item);
    if (type === 'chronic' || type === 'gynae') {
      const base = item.toLowerCase().split(/[\s(/]+/)[0];
      return chronic.some((c) => c.toLowerCase().includes(base));
    }
    return surgicalHistory.toLowerCase().includes(item.toLowerCase());
  };

  return (
    <div className="space-y-2 pt-2 border-t border-slate-200/80">
      <div className="flex items-center justify-between">
        <span className="font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5 text-xs">
          <History className="h-3.5 w-3.5 text-teal-600" />
          H/O
        </span>
        <button
          type="button"
          onClick={() => setShowAllCategories(!showAllCategories)}
          className="text-[10px] font-bold text-teal-800 bg-teal-50 hover:bg-teal-100 flex items-center gap-0.5 px-2 py-0.5 rounded border border-teal-200 transition-colors"
        >
          {showAllCategories ? <>Hide <ChevronUp className="h-3 w-3" /></> : <>+ Categories <ChevronDown className="h-3 w-3" /></>}
        </button>
      </div>

      {/* 0ms Autocomplete Search Input for History */}
      <div className="flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-2.5 py-1 focus-within:border-teal-600 focus-within:ring-2 focus-within:ring-teal-500/20">
        <ClinicalAutocompleteInput
          value={searchInput}
          onChange={setSearchInput}
          onSelect={handleSelectHistorySuggestion}
          onSubmitFreeText={handleAddFreeHistory}
          searchFn={searchHistorySuggestions}
          placeholder="Search history (DM, HTN, Asthma, Allergy)..."
        />
      </div>

      {/* Active Selected Badges */}
      {(allergies.length > 0 || chronic.length > 0 || Boolean(surgicalHistory.trim())) && (
      <div className="flex flex-wrap gap-1 pt-0.5">
        {allergies.map((a) => (
          <span
            key={a}
            onClick={() => void toggleAllergy(a)}
            className="cursor-pointer inline-flex items-center gap-1 rounded-md bg-rose-50 border border-rose-300 text-rose-700 px-2 py-0.5 text-[10px] font-bold hover:bg-rose-100 transition-colors shadow-2xs"
            title="ক্লিক করে রিমুভ করুন"
          >
            <ShieldAlert className="h-2.5 w-2.5 text-rose-600" /> ALLERGY: {a}
            <X className="h-2.5 w-2.5 ml-0.5 opacity-60" />
          </span>
        ))}
        {chronic.map((c, idx) => (
          <span
            key={`${c}-${idx}`}
            onClick={() =>
              setActiveChronicModifier({ conditionName: c.split(/[-:(]/)[0].trim(), existingText: c, index: idx })
            }
            className="cursor-pointer inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-300 text-amber-800 px-2 py-0.5 text-[10px] font-semibold hover:bg-amber-100 transition-colors shadow-2xs"
            title="ক্লিক করে সময়কাল ও স্ট্যাটাস নির্বাচন করুন"
          >
            <Clock className="h-2.5 w-2.5 text-amber-600" />
            <span>{c}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                const next = chronic.filter((_, i) => i !== idx);
                void updatePatient({ chronic_conditions: next });
                if (activeChronicModifier?.index === idx) {
                  setActiveChronicModifier(null);
                } else if (typeof activeChronicModifier?.index === 'number' && activeChronicModifier.index > idx) {
                  setActiveChronicModifier({ ...activeChronicModifier, index: activeChronicModifier.index - 1 });
                }
              }}
              className="ml-0.5 rounded hover:bg-amber-200/60 p-0.5 text-amber-700"
            >
              <X className="h-2.5 w-2.5" />
            </button>
          </span>
        ))}
        {surgicalHistory &&
          surgicalHistory.split(/[,;]\s*/).filter(Boolean).map((note, idx) => (
            <span
              key={idx}
              onClick={() => void toggleGeneralHistory(note)}
              className="cursor-pointer inline-flex items-center gap-1 rounded-md bg-teal-50 border border-teal-300 text-teal-800 px-2 py-0.5 text-[10px] font-semibold hover:bg-teal-100 transition-colors shadow-2xs"
              title="ক্লিক করে রিমুভ করুন"
            >
              • {note}
              <X className="h-2.5 w-2.5 ml-0.5 opacity-60" />
            </span>
          ))}
      </div>
      )}

      {/* Chronic Modifier Panel */}
      {activeChronicModifier && (
        <HistoryModifierPanel
          conditionName={activeChronicModifier.conditionName}
          existingText={activeChronicModifier.existingText}
          onApply={handleApplyChronicModifier}
          onRemove={handleRemoveChronic}
          onClose={() => setActiveChronicModifier(null)}
        />
      )}

      {/* Expanded 35+ Categorized History Drawer (Hidden by default to keep UI clean and calm) */}
      {showAllCategories && (
        <div className="rounded-xl border border-teal-200 bg-slate-50/80 p-2.5 space-y-2 text-xs animate-in fade-in duration-150">
          <div className="flex flex-wrap gap-1 border-b border-slate-200 pb-1.5">
            {TOP_HISTORY_ITEMS.map((item) => {
              const active = isSelected(item.type, item.label);
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => handleChipClick(item.type, item.label)}
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold border transition-all ${
                    active
                      ? item.type === 'allergy'
                        ? 'bg-rose-600 text-white border-rose-600 font-bold'
                        : 'bg-teal-700 text-white border-teal-700 font-bold'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-teal-400 hover:bg-teal-50'
                  }`}
                >
                  {active ? '✓ ' : '+ '}
                  {item.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap gap-1 border-b border-slate-200 pb-1.5">
            {HISTORY_CATEGORIES.map((cat, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setSelectedTab(idx)}
                className={`rounded px-2 py-0.5 text-[10px] font-bold transition-all ${
                  selectedTab === idx ? 'bg-teal-700 text-white shadow-2xs' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                }`}
              >
                {cat.title.split(' ')[0]}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1">
            {HISTORY_CATEGORIES[selectedTab].items.map((item) => {
              const type = HISTORY_CATEGORIES[selectedTab].type;
              const active = isSelected(type, item);
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => handleChipClick(type, item)}
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold border transition-all ${
                    active ? (type === 'allergy' ? 'bg-rose-600 text-white border-rose-600 font-bold' : 'bg-teal-700 text-white border-teal-700 font-bold') : 'bg-white text-slate-700 border-slate-200 hover:border-teal-500 hover:bg-teal-50'
                  }`}
                >
                  {active ? '✓ ' : '+ '}
                  {item}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
