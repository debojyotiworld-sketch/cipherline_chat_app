import { useEffect, useRef, useState } from 'react';
import { Send, Trash2, Loader2 } from 'lucide-react';
import { formatDuration } from '../lib/format';

interface VoiceRecorderProps {
  onSend: (audioBlob: Blob, durationSec: number, peaks: number[]) => Promise<void>;
  onCancel: () => void;
}

const PEAK_COUNT = 32;

function pickMimeType(): string {
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ];
  for (const mime of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

function downsamplePeaks(raw: number[], target: number): number[] {
  if (raw.length === 0) return Array.from({ length: target }, () => 0.25);
  const result: number[] = [];
  const step = raw.length / target;
  for (let i = 0; i < target; i++) {
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.floor((i + 1) * step));
    let maxVal = 0.08;
    for (let j = start; j < Math.min(end, raw.length); j++) {
      if (raw[j] > maxVal) maxVal = raw[j];
    }
    result.push(Math.min(1, Math.max(0.12, maxVal)));
  }
  return result;
}

export function VoiceRecorder({ onSend, onCancel }: VoiceRecorderProps) {
  const [elapsed, setElapsed] = useState(0);
  const [liveBars, setLiveBars] = useState<number[]>(Array.from({ length: 24 }, () => 0.14));
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const samplesRef = useRef<number[]>([]);
  const startedAtRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const actionRef = useRef<'send' | 'cancel' | null>(null);

  function cleanupMedia() {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (ctxRef.current) {
      void ctxRef.current.close().catch(() => {});
      ctxRef.current = null;
    }
  }

  useEffect(() => {
    let mounted = true;
    async function begin() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Microphone recording is not supported in this browser.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!mounted) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        const mimeType = pickMimeType();
        const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        recorderRef.current = recorder;
        chunksRef.current = [];
        samplesRef.current = [];

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
        };

        recorder.onstop = async () => {
          const action = actionRef.current;
          const durationSec = Math.max(1, (Date.now() - startedAtRef.current) / 1000);
          const resolvedMime = recorder.mimeType || mimeType || 'audio/webm';
          const blob = new Blob(chunksRef.current, { type: resolvedMime });
          const peaks = downsamplePeaks(samplesRef.current, PEAK_COUNT);
          cleanupMedia();

          if (action === 'send' && blob.size > 0) {
            setSending(true);
            try {
              await onSend(blob, durationSec, peaks);
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Failed to send voice note');
              setSending(false);
            }
          } else {
            onCancel();
          }
        };

        // Live waveform analyzer
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          ctxRef.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);

          const tick = () => {
            analyser.getByteFrequencyData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i++) sum += data[i];
            const level = Math.min(1, Math.max(0.12, (sum / data.length) / 160));
            samplesRef.current.push(level);
            setLiveBars((prev) => [...prev.slice(1), level]);
            rafRef.current = requestAnimationFrame(tick);
          };
          rafRef.current = requestAnimationFrame(tick);
        }

        startedAtRef.current = Date.now();
        recorder.start(100);
        timerRef.current = window.setInterval(() => {
          setElapsed((Date.now() - startedAtRef.current) / 1000);
        }, 200);
      } catch {
        setError('Microphone access was denied. Enable microphone permission to record voice messages.');
      }
    }

    void begin();
    return () => {
      mounted = false;
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        actionRef.current = 'cancel';
        recorderRef.current.stop();
      } else {
        cleanupMedia();
      }
    };
  }, []);

  function handleStopAndSend() {
    if (sending) return;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      actionRef.current = 'send';
      recorderRef.current.stop();
    }
  }

  function handleCancel() {
    if (sending) return;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      actionRef.current = 'cancel';
      recorderRef.current.stop();
    } else {
      cleanupMedia();
      onCancel();
    }
  }

  if (error) {
    return (
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
        <span>{error}</span>
        <button
          type="button"
          onClick={onCancel}
          className="px-3 py-1 rounded-md font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
        >
          Dismiss
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3 px-3 py-2 rounded-xl border border-indigo-200 dark:border-indigo-900/70 bg-indigo-50/70 dark:bg-indigo-950/30">
      <button
        type="button"
        onClick={handleCancel}
        disabled={sending}
        aria-label="Discard voice message"
        className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:text-red-600 hover:bg-red-50 dark:text-slate-400 dark:hover:text-red-400 dark:hover:bg-red-950/40 transition-colors cursor-pointer shrink-0"
      >
        <Trash2 className="w-4 h-4" />
      </button>

      <div className="flex items-center gap-2 shrink-0">
        <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" aria-hidden="true" />
        <span className="text-xs font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 w-10">
          {formatDuration(elapsed)}
        </span>
      </div>

      <div className="flex-1 flex items-center gap-[3px] h-7 overflow-hidden" aria-hidden="true">
        {liveBars.map((bar, i) => (
          <span
            key={i}
            className="flex-1 max-w-[4px] rounded-full bg-indigo-600 dark:bg-indigo-400 transition-transform duration-75"
            style={{ height: `${Math.max(16, Math.round(bar * 100))}%` }}
          />
        ))}
      </div>

      <button
        type="button"
        onClick={handleStopAndSend}
        disabled={sending}
        aria-label="Encrypt and send voice message"
        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
      >
        {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
        {sending ? 'Encrypting...' : 'Send'}
      </button>
    </div>
  );
}
