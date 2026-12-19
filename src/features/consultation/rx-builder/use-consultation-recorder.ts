'use client';

/**
 * Custom hook encapsulating MediaRecorder full-session audio capture (Pause/Resume/Upload)
 * alongside silent Web Speech API offline text backup.
 */
import { useEffect, useRef, useState, type ChangeEvent } from 'react';

export function formatAudioTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function useConsultationRecorder(lang: 'bn-BD' | 'en-US') {
  const [recordingState, setRecordingState] = useState<'idle' | 'recording' | 'paused'>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioName, setAudioName] = useState<string>('consultation-audio.webm');
  const [transcript, setTranscript] = useState('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recognitionRef = useRef<any>(null);
  const finalTranscriptRef = useRef<string>('');
  const isListeningRef = useRef(false);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, []);

  const stopSilentRecognition = () => {
    isListeningRef.current = false;
    try {
      recognitionRef.current?.stop();
    } catch {}
  };

  const startSilentRecognition = () => {
    if (typeof window === 'undefined') return;
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) return;

    try {
      recognitionRef.current?.stop();
    } catch {}

    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = lang;

    recognition.onresult = (event: any) => {
      let finalPart = '';
      let interimPart = '';
      for (let i = event.resultIndex; i < event.results.length; ++i) {
        const trans = event.results[i][0]?.transcript || '';
        if (event.results[i].isFinal) finalPart += trans + ' ';
        else interimPart += trans;
      }
      if (finalPart) finalTranscriptRef.current += finalPart;
      setTranscript((finalTranscriptRef.current + interimPart).trim());
    };

    recognition.onend = () => {
      if (isListeningRef.current) {
        setTimeout(() => {
          if (isListeningRef.current) {
            try {
              recognition.start();
            } catch {}
          }
        }, 250);
      }
    };

    try {
      recognition.start();
      recognitionRef.current = recognition;
    } catch {}
  };

  const cleanupMedia = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
    stopSilentRecognition();
  };

  const startRecording = async () => {
    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
      setAudioUrl(null);
    }
    setAudioBlob(null);
    setElapsedSec(0);
    chunksRef.current = [];
    finalTranscriptRef.current = '';
    setTranscript('');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : '';

      const recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        audioBitsPerSecond: 24000,
      });

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        const type = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type });
        setAudioBlob(blob);
        setAudioUrl(URL.createObjectURL(blob));
        setAudioName(`consultation-${new Date().toISOString().slice(11, 19).replace(/:/g, '-')}.webm`);
        cleanupMedia();
        setRecordingState('idle');
      };

      recorder.start(1000);
      mediaRecorderRef.current = recorder;
      setRecordingState('recording');

      timerRef.current = setInterval(() => setElapsedSec((p) => p + 1), 1000);
      isListeningRef.current = true;
      startSilentRecognition();
    } catch (err) {
      alert(`Microphone access failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const togglePauseResume = () => {
    const rec = mediaRecorderRef.current;
    if (!rec) return;
    if (recordingState === 'recording' && rec.state === 'recording') {
      rec.pause();
      if (timerRef.current) clearInterval(timerRef.current);
      stopSilentRecognition();
      setRecordingState('paused');
    } else if (recordingState === 'paused' && rec.state === 'paused') {
      rec.resume();
      timerRef.current = setInterval(() => setElapsedSec((p) => p + 1), 1000);
      isListeningRef.current = true;
      startSilentRecognition();
      setRecordingState('recording');
    }
  };

  const stopRecorderAndGetBlob = (): Promise<Blob | null> => {
    return new Promise((resolve) => {
      const rec = mediaRecorderRef.current;
      if (!rec || rec.state === 'inactive') {
        resolve(audioBlob);
        return;
      }
      const prevOnStop = rec.onstop;
      rec.onstop = (ev) => {
        if (typeof prevOnStop === 'function') prevOnStop.call(rec, ev);
        const type = rec.mimeType || 'audio/webm';
        resolve(new Blob(chunksRef.current, { type }));
      };
      rec.stop();
    });
  };

  const handleAudioUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    setAudioBlob(file);
    setAudioUrl(URL.createObjectURL(file));
    setAudioName(file.name);
    setElapsedSec(0);
  };

  const updateTranscript = (val: string) => {
    setTranscript(val);
    finalTranscriptRef.current = val + ' ';
  };

  return {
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
  };
}
