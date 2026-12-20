'use client';

/**
 * VoiceScribeDialog — Full-Session Consultation Audio Recorder & Offline Fallback Scribe.
 * - Online: Records full doctor-patient conversation or doctor summary (2-10 mins)
 *   as compressed audio via MediaRecorder (plus upload .mp3/.wav/.m4a), and processes
 *   in the background on "Done" to auto-populate the entire prescription.
 * - Offline: Preserves instant local speech-to-text / keyboard procedure seamlessly.
 */
import { useEffect, useState } from 'react';
import {
  Check,
  Download,
  Loader2,
  Mic,
  Pause,
  Play,
  Radio,
  Square,
  Upload,
  Zap,
} from 'lucide-react';

import { processVoiceConsultation } from '@/services/aiScribeService';
import { applyScribeToEncounter } from '@/services/scribeAutoApplyService';
import { startBackgroundAudioExtraction } from '@/services/scribeBackgroundStore';
import type { Encounter, Patient } from '@/types/schema';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { formatAudioTimer, useConsultationRecorder } from './use-consultation-recorder';

export function VoiceScribeDialog({
  encounter,
  patient,
}: {
  encounter: Encounter;
  patient: Patient;
}) {
  const [open, setOpen] = useState(false);
  const [lang, setLang] = useState<'bn-BD' | 'en-US'>('bn-BD');
  const [showOfflineText, setShowOfflineText] = useState(false);
  const [processingOffline, setProcessingOffline] = useState(false);

  const {
    recordingState,
    elapsedSec,
    audioBlob,
    audioUrl,
    audioName,
    transcript,
    updateTranscript,
    startRecording,
    togglePauseResume,
    stopRecorderAndGetBlob,
    handleAudioUpload,
  } = useConsultationRecorder(lang);

  useEffect(() => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const t = setTimeout(() => setShowOfflineText(true), 0);
      return () => clearTimeout(t);
    }
  }, []);

  const handleDoneAndExtract = async () => {
    try {
      const isOnline = typeof navigator === 'undefined' || navigator.onLine;
      const durationLabel = elapsedSec > 0 ? formatAudioTimer(elapsedSec) : 'Audio File';
      const finalBlob = recordingState !== 'idle' ? await stopRecorderAndGetBlob() : audioBlob;

      if (isOnline && finalBlob && finalBlob.size > 0) {
        startBackgroundAudioExtraction({
          encounterId: encounter.id,
          patientId: patient.id,
          patientContext: {
            age: patient.age,
            gender: patient.gender,
            chronic_conditions: patient.chronic_conditions,
            allergies: patient.allergies,
          },
          audioBlob: finalBlob,
          audioFilename: audioName,
          durationLabel,
          fallbackTranscript: transcript,
        });
        setOpen(false);
        return;
      }

      // Offline fallback: process existing text transcript synchronously
      const textToProcess = transcript.trim();
      if (!textToProcess) {
        alert('অডিও রেকর্ড করুন অথবা অফলাইন টেক্সট বক্সে লক্ষণ লিখুন।');
        return;
      }

      setProcessingOffline(true);
      const data = await processVoiceConsultation(textToProcess, {
        age: patient.age,
        gender: patient.gender,
        chronic_conditions: patient.chronic_conditions,
        allergies: patient.allergies,
      });
      await applyScribeToEncounter(encounter.id, patient.id, data);
      setOpen(false);
    } catch (err) {
      alert(`Scribe Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setProcessingOffline(false);
    }
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && recordingState !== 'idle') {
      void stopRecorderAndGetBlob();
    }
    setOpen(nextOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 hover:bg-teal-100/90 px-2.5 py-1 text-[11px] font-bold text-teal-800 shadow-2xs transition-all"
        >
          <Mic className="h-3.5 w-3.5 text-teal-600" />
          <span>AI Voice Scribe</span>
        </button>
      </DialogTrigger>

      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base text-slate-900">
            <Radio className="h-5 w-5 text-teal-600" />
            AI Consultation Audio Scribe
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-500">
            Record full consultation (2–5+ mins) or upload audio. On Done, AI extracts C/C, Vitals, Drug History, Labs &amp; Rx in the background.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 pt-1">
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col items-center gap-3 text-center">
            <div className="font-mono text-3xl font-bold tracking-wider text-slate-900">
              {formatAudioTimer(elapsedSec)}
            </div>

            {recordingState === 'recording' && (
              <div className="flex items-center gap-2 text-xs font-bold text-rose-600">
                <span className="h-2.5 w-2.5 rounded-full bg-rose-600 animate-ping" />
                Recording Audio... (Speak naturally in Bengali / English)
              </div>
            )}
            {recordingState === 'paused' && (
              <div className="text-xs font-bold text-amber-700">Recording Paused</div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2">
              {recordingState === 'idle' ? (
                <Button
                  type="button"
                  onClick={() => void startRecording()}
                  className="h-10 px-5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs gap-2"
                >
                  <Mic className="h-4 w-4" />
                  {audioBlob ? 'Record New' : 'Start Recording'}
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={togglePauseResume}
                    className="h-10 px-4 rounded-xl text-xs font-bold gap-1.5 border-slate-300"
                  >
                    {recordingState === 'recording' ? (
                      <><Pause className="h-4 w-4" /> Pause</>
                    ) : (
                      <><Play className="h-4 w-4" /> Resume</>
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={() => void stopRecorderAndGetBlob()}
                    className="h-10 px-4 rounded-xl text-xs font-bold gap-1.5"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" /> Stop
                  </Button>
                </>
              )}

              {recordingState === 'idle' && (
                <label className="h-10 px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-bold text-xs flex items-center gap-1.5 cursor-pointer transition-colors">
                  <Upload className="h-3.5 w-3.5" />
                  <span>Upload Audio</span>
                  <input type="file" accept="audio/*" onChange={handleAudioUpload} className="hidden" />
                </label>
              )}
            </div>

            {audioUrl && recordingState === 'idle' && (
              <div className="w-full pt-2 border-t border-slate-200 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <audio controls src={audioUrl} className="h-8 flex-1" />
                  <a
                    href={audioUrl}
                    download={audioName}
                    className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 flex items-center gap-1 shrink-0"
                    title="Download audio file"
                  >
                    <Download className="h-3.5 w-3.5" /> Save
                  </a>
                </div>
                <p className="text-[11px] font-medium text-teal-800">
                  অডিও প্রস্তুত — নিচের <b>Done &amp; Auto-Fill Full Prescription</b> বাটনে ক্লিক করুন, ডায়ালগ বন্ধ হয়ে ব্যাকগ্রাউন্ডে ৫–২০ সেকেন্ডে প্রেসক্রিপশন পূরণ হবে।
                </p>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-1">
              <span className="font-semibold text-slate-500 text-[11px]">Speech Lang:</span>
              <button
                type="button"
                onClick={() => setLang('bn-BD')}
                className={`rounded px-2 py-0.5 text-[11px] font-bold border ${lang === 'bn-BD' ? 'bg-teal-600 text-white border-teal-600' : 'bg-white text-slate-700'}`}
              >
                বাংলা
              </button>
              <button
                type="button"
                onClick={() => setLang('en-US')}
                className={`rounded px-2 py-0.5 text-[11px] font-bold border ${lang === 'en-US' ? 'bg-teal-600 text-white border-teal-600' : 'bg-white text-slate-700'}`}
              >
                English
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowOfflineText(!showOfflineText)}
              className="text-[11px] font-semibold text-teal-700 hover:underline"
            >
              {showOfflineText ? 'Hide Notes' : '+ Offline Notes / Text'}
            </button>
          </div>

          {showOfflineText && (
            <textarea
              rows={3}
              value={transcript}
              onChange={(e) => updateTranscript(e.target.value)}
              placeholder="Offline fallback notes or manual summary..."
              className="w-full rounded-xl border border-slate-300 p-2.5 text-xs text-slate-800 outline-none focus:border-teal-600"
            />
          )}

          <Button
            type="button"
            onClick={() => void handleDoneAndExtract()}
            disabled={processingOffline || (recordingState === 'idle' && !audioBlob && !transcript.trim())}
            className="w-full h-11 bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white font-bold text-xs rounded-xl shadow-xs flex items-center justify-center gap-2"
          >
            {processingOffline ? (
              <><Loader2 className="h-4 w-4 animate-spin" /> Processing Offline...</>
            ) : (
              <><Check className="h-4 w-4" /> <Zap className="h-3.5 w-3.5 text-amber-300" /> Done &amp; Auto-Fill Full Prescription</>
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
