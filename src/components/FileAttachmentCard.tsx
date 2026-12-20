import { useEffect, useState } from 'react';
import { Download, FileText, Image as ImageIcon, Loader2, Lock } from 'lucide-react';
import { downloadAndDecryptBlob } from '../lib/blobs';
import { formatBytes } from '../lib/format';
import type { FileAttachmentMeta } from '../types/chat';

interface FileAttachmentCardProps {
  meta: FileAttachmentMeta;
  channelKey: CryptoKey;
  own?: boolean;
  compact?: boolean;
}

const SAFE_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export function FileAttachmentCard({ meta, channelKey, own, compact }: FileAttachmentCardProps) {
  const isImage = SAFE_IMAGE_MIMES.has(meta.mimeType);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isImage || compact) return;
    let active = true;
    setBusy(true);
    downloadAndDecryptBlob(meta.blobId, meta.fileIv, meta.mimeType, channelKey)
      .then(({ objectUrl }) => {
        if (active) setPreviewUrl(objectUrl);
      })
      .catch(() => {
        if (active) setError('Could not decrypt preview');
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [isImage, compact, meta.blobId, meta.fileIv, meta.mimeType, channelKey]);

  async function handleDownload() {
    setBusy(true);
    setError(null);
    try {
      const { objectUrl } = await downloadAndDecryptBlob(
        meta.blobId,
        meta.fileIv,
        meta.mimeType,
        channelKey
      );
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = meta.fileName || 'encrypted-file';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 max-w-[300px]">
      {isImage && !compact && (
        <div className="rounded-lg overflow-hidden bg-slate-900/10 dark:bg-slate-950/40 min-h-[120px] flex items-center justify-center">
          {previewUrl ? (
            <img
              src={previewUrl}
              alt={meta.fileName}
              className="max-h-64 w-auto object-contain rounded-lg"
            />
          ) : busy ? (
            <div className="py-8 flex items-center gap-2 text-xs opacity-75">
              <Loader2 className="w-4 h-4 animate-spin" />
              Decrypting image...
            </div>
          ) : null}
        </div>
      )}

      <div
        className={`flex items-center gap-3 rounded-lg px-3 py-2.5 ${
          own
            ? 'bg-white/15 text-white'
            : compact
              ? 'bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100'
              : 'bg-slate-100 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100'
        }`}
      >
        <div
          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
            own ? 'bg-white/20 text-white' : 'bg-indigo-100 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400'
          }`}
        >
          {isImage ? <ImageIcon className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium truncate" title={meta.fileName}>
            {meta.fileName}
          </p>
          <p
            className={`text-[11px] font-mono tabular-nums flex items-center gap-1.5 mt-0.5 ${
              own ? 'text-indigo-100' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <span>{formatBytes(meta.size)}</span>
            <span aria-hidden="true">·</span>
            <Lock className="w-2.5 h-2.5 shrink-0" />
            <span>Encrypted</span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleDownload()}
          disabled={busy}
          aria-label={`Download ${meta.fileName}`}
          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
            own
              ? 'hover:bg-white/20 text-white'
              : 'hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300'
          }`}
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
        </button>
      </div>

      {error && (
        <p className={`text-[11px] ${own ? 'text-red-100' : 'text-red-600 dark:text-red-400'}`}>
          {error}
        </p>
      )}
    </div>
  );
}
