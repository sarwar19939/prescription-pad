'use client';

/**
 * Non-blocking status banner in EncounterPad displaying background audio extraction
 * progress, extracted clinical summary counts, audio download, and 1-click Undo.
 */
import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Loader2,
  RotateCcw,
  X,
} from 'lucide-react';

import type { ScribeBackgroundJob } from '@/services/aiAudioScribeTypes';
import {
  dismissScribeJob,
  getScribeJob,
  subscribeScribeJob,
} from '@/services/scribeBackgroundStore';
import { Button } from '@/components/ui/button';

export function ScribeStatusBanner({ encounterId }: { encounterId: string }) {
  const [job, setJob] = useState<ScribeBackgroundJob | undefined>(() => getScribeJob(encounterId));
  const [undoing, setUndoing] = useState(false);

  useEffect(() => {
    setJob(getScribeJob(encounterId));
    return subscribeScribeJob(() => {
      setJob(getScribeJob(encounterId));
    });
  }, [encounterId]);

  if (!job || job.status === 'idle') return null;

  if (job.status === 'processing') {
    return (
      <div className="sticky top-2 z-30 rounded-xl border border-indigo-200 bg-indigo-50/95 backdrop-blur-xs px-4 py-2.5 text-xs text-indigo-950 flex flex-wrap items-center justify-between gap-3 shadow-sm print:hidden">
        <div className="flex items-center gap-2.5">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-600 shrink-0" />
          <div className="flex flex-col">
            <span className="font-bold">
              AI অডিও বিশ্লেষণ করছে ({job.durationLabel})…
            </span>
            <span className="text-[11px] text-indigo-700">
              সাধারণত ৫–২০ সেকেন্ড লাগে। কাজ শেষ হলে নিজে থেকেই C/C, Vitals, History, Ix, Dx ও Rx পূরণ হবে।
            </span>
          </div>
        </div>
        {job.audioUrl && (
          <a
            href={job.audioUrl}
            download={job.audioFilename || 'consultation.webm'}
            className="text-[11px] font-bold text-indigo-700 hover:underline flex items-center gap-1 shrink-0"
          >
            <Download className="h-3.5 w-3.5" /> Audio
          </a>
        )}
      </div>
    );
  }

  if (job.status === 'error') {
    return (
      <div className="sticky top-2 z-30 rounded-xl border border-rose-200 bg-rose-50/95 backdrop-blur-xs px-4 py-2.5 text-xs text-rose-900 flex flex-wrap items-center justify-between gap-2 shadow-sm print:hidden">
        <div className="flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
          <span className="font-semibold">অডিও এক্সট্র্যাকশন ব্যর্থ হয়েছে: {job.error}</span>
        </div>
        <div className="flex items-center gap-2">
          {job.retry && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={job.retry}
              className="h-7 px-2.5 rounded-lg border-rose-300 bg-white hover:bg-rose-100 text-[11px] font-bold text-rose-900 gap-1"
            >
              <RotateCcw className="h-3 w-3" /> Retry
            </Button>
          )}
          {job.audioUrl && (
            <a
              href={job.audioUrl}
              download={job.audioFilename || 'consultation.webm'}
              className="text-[11px] font-bold text-rose-800 bg-white border border-rose-300 px-2.5 py-1 rounded-lg flex items-center gap-1"
            >
              <Download className="h-3.5 w-3.5" /> Save Audio
            </a>
          )}
          <button
            type="button"
            onClick={() => dismissScribeJob(encounterId)}
            className="p-1 text-rose-500 hover:text-rose-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  const s = job.summary;
  const chips = [
    s?.complaintsAdded ? `${s.complaintsAdded} C/C` : null,
    s?.vitalsUpdated ? `${s.vitalsUpdated} Vitals` : null,
    s?.drugHistoryAdded ? `${s.drugHistoryAdded} Drug Hx` : null,
    s?.historyAdded ? `${s.historyAdded} H/O` : null,
    s?.labsAdded ? `${s.labsAdded} Ix` : null,
    s?.diagnosesAdded ? `${s.diagnosesAdded} Dx` : null,
    s?.medicinesAdded ? `${s.medicinesAdded} Rx` : null,
    s?.adviceAdded ? `${s.adviceAdded} Advice` : null,
  ].filter(Boolean);

  if (chips.length === 0) {
    return (
      <div className="sticky top-2 z-30 rounded-xl border border-amber-300 bg-amber-50/95 backdrop-blur-xs px-4 py-2.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2 shadow-sm print:hidden">
        <div className="flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
          <span className="font-semibold">
            অডিও ({job.durationLabel}) প্রসেস হয়েছে, কিন্তু কোনো নতুন তথ্য পাওয়া যায়নি। আবার চেষ্টা করুন অথবা স্পষ্ট করে বলুন।
          </span>
        </div>
        <div className="flex items-center gap-2">
          {job.retry && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={job.retry}
              className="h-7 px-2.5 rounded-lg border-amber-300 bg-white hover:bg-amber-100 text-[11px] font-bold text-amber-900 gap-1"
            >
              <RotateCcw className="h-3 w-3" /> Retry
            </Button>
          )}
          {job.audioUrl && (
            <a
              href={job.audioUrl}
              download={job.audioFilename || 'consultation.webm'}
              className="h-7 px-2.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 text-[11px] font-bold text-amber-900 flex items-center gap-1"
            >
              <Download className="h-3 w-3" /> Audio
            </a>
          )}
          <button
            type="button"
            onClick={() => dismissScribeJob(encounterId)}
            className="p-1 text-amber-600 hover:text-amber-900"
            title="Dismiss"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="sticky top-2 z-30 rounded-xl border border-emerald-200 bg-emerald-50/95 backdrop-blur-xs px-4 py-2.5 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2 shadow-sm print:hidden">
      <div className="flex flex-wrap items-center gap-2">
        <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
        <span className="font-bold">Audio Auto-Filled:</span>
        <span className="font-semibold text-emerald-800">{chips.join(' · ')}</span>
        {job.result?.ai_model && (
          <span className="rounded bg-emerald-100 border border-emerald-300/70 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-900">
            {job.result.ai_model}
          </span>
        )}
      </div>

      <div className="flex items-center gap-2">
        {job.audioUrl && (
          <a
            href={job.audioUrl}
            download={job.audioFilename || 'consultation.webm'}
            className="h-7 px-2.5 rounded-lg border border-emerald-300 bg-white hover:bg-emerald-100 text-[11px] font-bold text-emerald-900 flex items-center gap-1"
          >
            <Download className="h-3 w-3" /> Audio
          </a>
        )}
        {job.undo && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={undoing}
            onClick={async () => {
              setUndoing(true);
              try {
                await job.undo?.();
                dismissScribeJob(encounterId);
              } finally {
                setUndoing(false);
              }
            }}
            className="h-7 px-2.5 rounded-lg border-emerald-300 bg-white hover:bg-rose-50 hover:text-rose-700 text-[11px] font-bold text-emerald-900 gap-1"
          >
            <RotateCcw className="h-3 w-3" /> Undo AI Fill
          </Button>
        )}
        <button
          type="button"
          onClick={() => dismissScribeJob(encounterId)}
          className="p-1 text-emerald-600 hover:text-emerald-900"
          title="Dismiss"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
