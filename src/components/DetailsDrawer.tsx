import { useState } from 'react';
import {
  Check,
  Copy,
  Link2,
  Lock,
  LogOut,
  ShieldCheck,
  UserPlus,
  X,
  UserMinus,
  Loader2,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { FileAttachmentCard } from './FileAttachmentCard';
import { VoiceMessagePlayer } from './VoiceMessagePlayer';
import { computeSafetyNumber, type IdentityKeyBundle } from '../lib/crypto';
import type {
  Channel,
  ChannelMember,
  DecryptedMessage,
  PresenceUser,
  UserDirectoryProfile,
} from '../types/chat';

interface DetailsDrawerProps {
  channel: Channel;
  channelKey: CryptoKey | null;
  members: ChannelMember[];
  messages: DecryptedMessage[];
  presence: PresenceUser[];
  myUid: string;
  myKeys: IdentityKeyBundle;
  directory: UserDirectoryProfile[];
  onClose: () => void;
  onAddMember: (user: UserDirectoryProfile) => Promise<void>;
  onCreateInvite: () => Promise<string>;
  onLeave: () => Promise<void>;
  onRemoveMember: (member: ChannelMember) => Promise<void>;
  onRefreshDirectory: () => Promise<void>;
}

export function DetailsDrawer({
  channel,
  channelKey,
  members,
  messages,
  presence,
  myUid,
  myKeys,
  directory,
  onClose,
  onAddMember,
  onCreateInvite,
  onLeave,
  onRemoveMember,
  onRefreshDirectory,
}: DetailsDrawerProps) {
  const [tab, setTab] = useState<'info' | 'files' | 'voice'>('info');
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [showAddPicker, setShowAddPicker] = useState(false);
  const [addingUid, setAddingUid] = useState<string | null>(null);
  const [safetyPair, setSafetyPair] = useState<{ name: string; code: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const myMember = members.find((m) => m.uid === myUid);
  const isAdmin = myMember?.role === 'owner' || myMember?.role === 'admin';
  const onlineSet = new Set(presence.map((p) => p.uid));
  const memberSet = new Set(members.map((m) => m.uid));
  const availableToAdd = directory.filter((u) => !memberSet.has(u.uid));

  const sharedFiles = messages.filter((m) => m.type === 'file' && m.decrypted?.file);
  const sharedVoices = messages.filter((m) => m.type === 'voice' && m.decrypted?.voice);

  async function handleInvite() {
    setError(null);
    setInviteLoading(true);
    try {
      const url = await onCreateInvite();
      setInviteUrl(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create invite link');
    } finally {
      setInviteLoading(false);
    }
  }

  async function handleCopyInvite() {
    if (!inviteUrl) return;
    await navigator.clipboard.writeText(inviteUrl);
    setCopiedInvite(true);
    window.setTimeout(() => setCopiedInvite(false), 1800);
  }

  async function handleVerifyMember(member: ChannelMember) {
    const code = await computeSafetyNumber(myKeys.publicKeyJwk, member.publicKeyJwk);
    setSafetyPair({ name: member.displayName, code });
  }

  return (
    <aside className="w-full lg:w-[320px] shrink-0 h-full border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1521] flex flex-col">
      <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Channel details</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close channel details"
          className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Segmented tabs */}
      <div className="px-4 pt-3 shrink-0">
        <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
          {(['info', 'files', 'voice'] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer capitalize ${
                tab === key
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {key === 'info' ? 'Info' : key === 'files' ? `Files (${sharedFiles.length})` : `Voice (${sharedVoices.length})`}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto cl-scroll px-4 py-4 space-y-6">
        {tab === 'info' && (
          <>
            <section>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{channel.name}</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                {channel.description || 'End-to-end encrypted workspace channel.'}
              </p>
              <div className="mt-3 flex items-start gap-2.5 text-xs text-emerald-700 dark:text-emerald-400">
                <Lock className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <span className="leading-relaxed">
                  Messages, files, and voice notes are encrypted with AES-256-GCM before leaving your device.
                </span>
              </div>
              <p className="mt-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-500">
                Key version v{channel.keyVersion} · ECDH P-256
              </p>
            </section>

            {error && (
              <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            {channel.kind === 'group' && isAdmin && (
              <section className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">Invite teammates</h4>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleInvite()}
                    disabled={inviteLoading || !channelKey}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-medium cursor-pointer transition-colors whitespace-nowrap"
                  >
                    {inviteLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
                    Invite link
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !showAddPicker;
                      setShowAddPicker(next);
                      if (next) void onRefreshDirectory();
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    Add user
                  </button>
                </div>

                {inviteUrl && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 space-y-2">
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Share this link. The decryption secret stays in the URL hash fragment and is never sent to the server.
                    </p>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={inviteUrl}
                        aria-label="Encrypted invite link"
                        className="flex-1 min-w-0 text-[11px] font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded px-2 py-1.5 text-slate-700 dark:text-slate-300"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCopyInvite()}
                        className="px-2.5 py-1.5 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium cursor-pointer shrink-0 inline-flex items-center gap-1"
                      >
                        {copiedInvite ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                )}

                {showAddPicker && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 divide-y divide-slate-200 dark:divide-slate-800 max-h-48 overflow-y-auto cl-scroll">
                    {availableToAdd.length === 0 ? (
                      <p className="p-3 text-xs text-slate-500 dark:text-slate-400">
                        All registered directory members are already in this channel.
                      </p>
                    ) : (
                      availableToAdd.map((user) => (
                        <button
                          key={user.uid}
                          type="button"
                          disabled={addingUid === user.uid}
                          onClick={async () => {
                            setAddingUid(user.uid);
                            try {
                              await onAddMember(user);
                            } catch (err) {
                              setError(err instanceof Error ? err.message : 'Failed to add member');
                            } finally {
                              setAddingUid(null);
                            }
                          }}
                          className="w-full px-3 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left transition-colors cursor-pointer"
                        >
                          <Avatar name={user.displayName} src={user.photoURL} size="xs" />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                              {user.displayName}
                            </p>
                            <p className="text-[10px] font-mono text-slate-500 truncate">
                              {user.keyFingerprint.slice(0, 14)}
                            </p>
                          </div>
                          {addingUid === user.uid ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />
                          ) : (
                            <UserPlus className="w-3.5 h-3.5 text-slate-400" />
                          )}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </section>
            )}

            {safetyPair && (
              <section className="rounded-lg border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/70 dark:bg-indigo-950/30 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-indigo-900 dark:text-indigo-200 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Safety number
                  </span>
                  <button
                    type="button"
                    onClick={() => setSafetyPair(null)}
                    className="text-indigo-500 hover:text-indigo-700 cursor-pointer"
                    aria-label="Close safety number"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  Compare this code with {safetyPair.name} on another channel to verify key integrity.
                </p>
                <p className="font-mono text-xs tabular-nums tracking-wider text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-950 border border-indigo-100 dark:border-indigo-900/60 rounded px-2.5 py-2 text-center">
                  {safetyPair.code}
                </p>
              </section>
            )}

            <section className="pt-4 border-t border-slate-200 dark:border-slate-800">
              <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-3">
                Members ({members.length})
              </h4>
              <div className="space-y-1">
                {members.map((member) => (
                  <div
                    key={member.uid}
                    className="flex items-center gap-2.5 px-2 py-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <Avatar
                      name={member.displayName}
                      src={member.photoURL}
                      size="sm"
                      online={onlineSet.has(member.uid)}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {member.displayName}
                        {member.uid === myUid ? ' (you)' : ''}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate capitalize">
                        {member.role}
                        {onlineSet.has(member.uid) ? ' · Online' : ''}
                      </p>
                    </div>
                    {member.uid !== myUid && (
                      <button
                        type="button"
                        onClick={() => void handleVerifyMember(member)}
                        title="Verify safety number"
                        className="p-1.5 rounded text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {isAdmin && member.uid !== myUid && member.role !== 'owner' && (
                      <button
                        type="button"
                        onClick={() => void onRemoveMember(member)}
                        title="Remove member"
                        className="p-1.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </section>

            <section className="pt-4 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => void onLeave()}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-medium transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Leave channel
              </button>
            </section>
          </>
        )}

        {tab === 'files' && (
          <div className="space-y-2.5">
            {sharedFiles.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-8">
                No encrypted files have been shared in this channel yet.
              </p>
            ) : (
              channelKey &&
              sharedFiles.map((msg) => (
                <div key={msg.id} className="space-y-1">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{msg.senderName}</p>
                  <FileAttachmentCard meta={msg.decrypted!.file!} channelKey={channelKey} compact />
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'voice' && (
          <div className="space-y-3">
            {sharedVoices.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-8">
                No voice messages have been sent in this channel yet.
              </p>
            ) : (
              channelKey &&
              sharedVoices.map((msg) => (
                <div
                  key={msg.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 space-y-2"
                >
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{msg.senderName}</p>
                  <VoiceMessagePlayer meta={msg.decrypted!.voice!} channelKey={channelKey} />
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
