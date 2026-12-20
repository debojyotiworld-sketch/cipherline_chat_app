import { useEffect, useRef, useState } from 'react';
import { Pause, Play, Loader2, AlertCircle } from 'lucide-react';
import { downloadAndDecryptBlob } from '../lib/blobs';
import { formatDuration } from '../lib/format';
import type { VoiceMessageMeta } from '../types/chat';

interface VoiceMessagePlayerProps {
  meta: VoiceMessageMeta;
  channelKey: CryptoKey;
  own?: boolean;
}

export function VoiceMessagePlayer({ meta, channelKey, own }: VoiceMessagePlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(meta.durationSec || 0);
  const [rate, setRate] = useState(1);

  const peaks = meta.peaks?.length ? meta.peaks : Array.from({ length: 28 }, (_, i) => 0.25 + ((i * 19) % 70) / 100);

  async function ensureLoaded(): Promise<string | null> {
    if (objectUrl) return objectUrl;
    setLoading(true);
    setError(null);
    try {
      const { objectUrl: url } = await downloadAndDecryptBlob(
        meta.blobId,
        meta.fileIv,
        meta.mimeType || 'audio/webm',
        channelKey
      );
      setObjectUrl(url);
      return url;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to decrypt audio');
      return null;
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = rate;
  }, [rate, objectUrl]);

  async function togglePlay() {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
      return;
    }
    const url = await ensureLoaded();
    if (!url) return;
    if (audio.src !== url) {
      audio.src = url;
      audio.load();
    }
    try {
      await audio.play();
      setPlaying(true);
    } catch {
      setError('Playback blocked by browser');
    }
  }

  function handleSeek(index: number) {
    const audio = audioRef.current;
    if (!audio || !objectUrl || !duration) return;
    const ratio = index / Math.max(1, peaks.length - 1);
    audio.currentTime = ratio * duration;
    setCurrentTime(audio.currentTime);
  }

  function cycleRate() {
    setRate((prev) => (prev === 1 ? 1.5 : prev === 1.5 ? 2 : 1));
  }

  const progressRatio = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  return (
    <div className="flex items-center gap-3 min-w-[230px] max-w-[320px]">
      <audio
        ref={audioRef}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        className="hidden"
      />

      <button
        type="button"
        onClick={() => void togglePlay()}
        disabled={loading}
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
          own
            ? 'bg-white/20 hover:bg-white/30 text-white'
            : 'bg-indigo-600 hover:bg-indigo-700 text-white'
        }`}
      >
        {loading ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : playing ? (
          <Pause className="w-4 h-4" />
        ) : (
          <Play className="w-4 h-4 ml-0.5" />
        )}
      </button>

      <div className="flex-1 min-w-0">
        {error ? (
          <div className="flex items-center gap-1.5 text-xs text-red-200 dark:text-red-400">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{error}</span>
          </div>
        ) : (
          <div className="flex items-center gap-[2px] h-7" role="group" aria-label="Audio waveform">
            {peaks.map((peak, idx) => {
              const barRatio = idx / Math.max(1, peaks.length - 1);
              const active = barRatio <= progressRatio && (playing || currentTime > 0);
              const heightPct = Math.max(18, Math.min(100, Math.round(peak * 100)));
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handleSeek(idx)}
                  aria-label={`Seek to ${Math.round(barRatio * 100)}%`}
                  className="flex-1 h-full flex items-center justify-center cursor-pointer"
                >
                  <span
                    className={`w-full max-w-[3px] rounded-full transition-colors ${
                      own
                        ? active
                          ? 'bg-white'
                          : 'bg-white/40'
                        : active
                          ? 'bg-indigo-600 dark:bg-indigo-400'
                          : 'bg-slate-300 dark:bg-slate-600'
                    }`}
                    style={{ height: `${heightPct}%` }}
                  />
                </button>
              );
            })}
          </div>
        )}
        <div
          className={`flex items-center justify-between text-[11px] font-mono tabular-nums mt-0.5 ${
            own ? 'text-indigo-100' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <span>{formatDuration(playing || currentTime > 0 ? currentTime : duration)}</span>
          <button
            type="button"
            onClick={cycleRate}
            className="hover:underline cursor-pointer font-medium"
          >
            {rate}x
          </button>
        </div>
      </div>
    </div>
  );
}
