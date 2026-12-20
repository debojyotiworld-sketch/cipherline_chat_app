import { useState, type FormEvent } from 'react';
import { Check, Copy, KeyRound, Lock, Loader2, X, ShieldCheck } from 'lucide-react';
import { Avatar } from './Avatar';
import { decryptKeyBackup, saveIdentityKeys, type IdentityKeyBundle } from '../lib/crypto';
import type { DecryptedMessage, UserDirectoryProfile, UserKeyBackup } from '../types/chat';

function ModalFrame({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden shadow-xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function NewChannelModal({
  directory,
  myUid,
  onCreate,
  onClose,
}: {
  directory: UserDirectoryProfile[];
  myUid: string;
  onCreate: (name: string, description: string, members: UserDirectoryProfile[]) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [selectedUids, setSelectedUids] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const peers = directory.filter((u) => u.uid !== myUid);

  function togglePeer(uid: string) {
    setSelectedUids((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError('Channel name is required.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const selected = peers.filter((p) => selectedUids.includes(p.uid));
      await onCreate(name.trim(), description.trim(), selected);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create channel');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ModalFrame title="New encrypted group channel" onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            Channel name
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            placeholder="e.g. design-review"
            autoFocus
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            Description (optional)
          </label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={240}
            placeholder="What this channel is for"
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          />
        </div>

        {peers.length > 0 && (
          <div>
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
              Add members now (optional)
            </p>
            <div className="max-h-40 overflow-y-auto cl-scroll rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
              {peers.map((peer) => {
                const checked = selectedUids.includes(peer.uid);
                return (
                  <button
                    key={peer.uid}
                    type="button"
                    onClick={() => togglePeer(peer.uid)}
                    className={`w-full px-3 py-2 flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                      checked
                        ? 'bg-indigo-50 dark:bg-indigo-950/40'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <Avatar name={peer.displayName} src={peer.photoURL} size="xs" />
                    <span className="flex-1 text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                      {peer.displayName}
                    </span>
                    <span
                      className={`w-4 h-4 rounded flex items-center justify-center border ${
                        checked
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'border-slate-300 dark:border-slate-600'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white cursor-pointer"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Create channel
          </button>
        </div>
      </form>
    </ModalFrame>
  );
}

export function NewDirectModal({
  directory,
  myUid,
  onStartDirect,
  onClose,
}: {
  directory: UserDirectoryProfile[];
  myUid: string;
  onStartDirect: (peer: UserDirectoryProfile) => Promise<void>;
  onClose: () => void;
}) {
  const [search, setSearch] = useState('');
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const peers = directory
    .filter((u) => u.uid !== myUid)
    .filter((u) => u.displayName.toLowerCase().includes(search.toLowerCase()));

  return (
    <ModalFrame title="Start a direct message" onClose={onClose}>
      <div className="space-y-4">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search registered users..."
          autoFocus
          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
        />

        {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}

        <div className="max-h-64 overflow-y-auto cl-scroll divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800">
          {peers.length === 0 ? (
            <p className="p-5 text-xs text-center text-slate-500 dark:text-slate-400 leading-relaxed">
              No other users have signed in yet. Open this app in a second Google account or share a group channel invite link to chat in real time.
            </p>
          ) : (
            peers.map((peer) => (
              <button
                key={peer.uid}
                type="button"
                disabled={busyUid === peer.uid}
                onClick={async () => {
                  setBusyUid(peer.uid);
                  setError(null);
                  try {
                    await onStartDirect(peer);
                    onClose();
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Failed to start conversation');
                  } finally {
                    setBusyUid(null);
                  }
                }}
                className="w-full px-3 py-2.5 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-left cursor-pointer transition-colors"
              >
                <Avatar name={peer.displayName} src={peer.photoURL} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {peer.displayName}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 truncate">
                    {peer.keyFingerprint.slice(0, 19)}
                  </p>
                </div>
                {busyUid === peer.uid && <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />}
              </button>
            ))
          )}
        </div>
      </div>
    </ModalFrame>
  );
}

export function KeyBackupModal({
  uid,
  keys,
  existingBackup,
  onSaveBackup,
  onRestoredKeys,
  onClose,
}: {
  uid: string;
  keys: IdentityKeyBundle;
  existingBackup: UserKeyBackup | null;
  onSaveBackup: (passphrase: string) => Promise<void>;
  onRestoredKeys: (restored: IdentityKeyBundle) => Promise<void>;
  onClose: () => void;
}) {
  const [passphrase, setPassphrase] = useState('');
  const [mode, setMode] = useState<'backup' | 'restore'>('backup');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  async function copyFingerprint() {
    await navigator.clipboard.writeText(keys.fingerprint);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (passphrase.length < 8) {
      setStatus({ ok: false, text: 'Use a recovery passphrase with at least 8 characters.' });
      return;
    }
    setBusy(true);
    setStatus(null);
    try {
      if (mode === 'backup') {
        await onSaveBackup(passphrase);
        setStatus({ ok: true, text: 'Encrypted key backup saved. Your passphrase never left this browser.' });
      } else {
        if (!existingBackup) throw new Error('No cloud key backup exists for this account yet.');
        const jwk = await decryptKeyBackup(
          existingBackup.wrappedPrivateKey,
          existingBackup.salt,
          existingBackup.iv,
          existingBackup.iterations,
          passphrase
        );
        const restored = await saveIdentityKeys(uid, jwk);
        await onRestoredKeys(restored);
        setStatus({ ok: true, text: 'Identity key restored and synced to this browser.' });
      }
      setPassphrase('');
    } catch (err) {
      setStatus({
        ok: false,
        text: err instanceof Error && err.message.includes('backup') ? err.message : 'Incorrect passphrase or backup could not be decrypted.',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalFrame title="Identity key & recovery" onClose={onClose}>
      <div className="space-y-5">
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              Your ECDH P-256 fingerprint
            </span>
            <button
              type="button"
              onClick={() => void copyFingerprint()}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
            >
              {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100 break-all">
            {keys.fingerprint}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
          <button
            type="button"
            onClick={() => {
              setMode('backup');
              setStatus(null);
            }}
            className={`py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
              mode === 'backup'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Back up key
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('restore');
              setStatus(null);
            }}
            className={`py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
              mode === 'restore'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Restore key
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            {mode === 'backup'
              ? 'Encrypt your private identity key with a passphrase (PBKDF2 250k rounds + AES-256-GCM) so you can unlock history on another device.'
              : existingBackup
                ? 'Enter the passphrase you used when backing up your key to restore access on this device.'
                : 'No backup has been saved for this account yet.'}
          </p>
          <input
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder="Recovery passphrase (min 8 chars)"
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          />
          {status && (
            <p
              className={`text-xs ${
                status.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
              }`}
            >
              {status.text}
            </p>
          )}
          <button
            type="submit"
            disabled={busy || (mode === 'restore' && !existingBackup)}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
            {mode === 'backup' ? 'Save encrypted backup' : 'Restore identity key'}
          </button>
        </form>
      </div>
    </ModalFrame>
  );
}

export function InspectMessageModal({
  message,
  onClose,
}: {
  message: DecryptedMessage;
  onClose: () => void;
}) {
  return (
    <ModalFrame title="Message encryption details" onClose={onClose}>
      <div className="space-y-4">
        <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
          <Lock className="w-3.5 h-3.5 shrink-0" />
          <span>Sealed with AES-256-GCM · Key version v{message.keyVersion}</span>
        </div>

        <div>
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
            Stored ciphertext in Firestore (unreadable without channel key)
          </p>
          <pre className="text-[11px] font-mono bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-3 overflow-x-auto break-all whitespace-pre-wrap text-slate-700 dark:text-slate-300 max-h-36">
            {message.ciphertext}
          </pre>
        </div>

        <div>
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
            Initialization vector (12-byte random nonce, base64)
          </p>
          <p className="text-xs font-mono bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-slate-700 dark:text-slate-300 break-all">
            {message.iv}
          </p>
        </div>

        <div>
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
            Decrypted payload in browser memory
          </p>
          <pre className="text-[11px] font-mono bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900/60 rounded-lg p-3 overflow-x-auto break-all whitespace-pre-wrap text-slate-900 dark:text-slate-100 max-h-36">
            {JSON.stringify(message.decrypted ?? { error: message.decryptError }, null, 2)}
          </pre>
        </div>
      </div>
    </ModalFrame>
  );
}
