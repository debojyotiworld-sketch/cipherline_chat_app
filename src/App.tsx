import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  limitToLast,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import {
  Hash,
  Info,
  KeyRound,
  Lock,
  LogOut,
  Menu,
  MessageSquarePlus,
  Mic,
  Moon,
  Paperclip,
  Plus,
  Reply,
  Search,
  Send,
  Sun,
  Trash2,
  Upload,
  X,
  Loader2,
  Eye,
} from 'lucide-react';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './lib/firebase';
import {
  decryptMessagePayload,
  loadOrCreateIdentityKeys,
  unwrapChannelKeyFromMember,
  type IdentityKeyBundle,
} from './lib/crypto';
import {
  addMemberToChannel,
  createDirectChannel,
  createEncryptedInvite,
  createGroupChannel,
  deleteEncryptedMessage,
  getKeyBackup,
  joinChannelWithInvite,
  leaveChannel,
  listDirectoryUsers,
  removeMember,
  saveKeyBackup,
  sendEncryptedMessage,
  syncUserProfile,
} from './lib/chatService';
import { uploadEncryptedBlob } from './lib/blobs';
import { realtime } from './lib/realtime';
import { formatRelativeDate, formatSidebarTime, formatTime } from './lib/format';
import { AuthScreen } from './components/AuthScreen';
import { Avatar } from './components/Avatar';
import { DetailsDrawer } from './components/DetailsDrawer';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FileAttachmentCard } from './components/FileAttachmentCard';
import {
  InspectMessageModal,
  KeyBackupModal,
  NewChannelModal,
  NewDirectModal,
} from './components/Modals';
import { VoiceMessagePlayer } from './components/VoiceMessagePlayer';
import { VoiceRecorder } from './components/VoiceRecorder';
import type {
  Channel,
  ChannelMember,
  DecryptedMessage,
  EncryptedMessageDoc,
  PresenceUser,
  UserChannelRef,
  UserDirectoryProfile,
  UserKeyBackup,
} from './types/chat';

const MAX_UPLOAD_BYTES = 14 * 1024 * 1024; // 14 MB plaintext cap

function CipherlineWorkspace() {
  // Theme
  const [dark, setDark] = useState<boolean>(() =>
    document.documentElement.classList.contains('dark')
  );

  // Auth & cryptographic identity
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [keys, setKeys] = useState<IdentityKeyBundle | null>(null);
  const [keyBackup, setKeyBackup] = useState<UserKeyBackup | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Sidebar & directory state
  const [channelRefs, setChannelRefs] = useState<UserChannelRef[]>([]);
  const [directory, setDirectory] = useState<UserDirectoryProfile[]>([]);
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [sidebarFilter, setSidebarFilter] = useState<'all' | 'group' | 'direct'>('all');
  const [sidebarSearch, setSidebarSearch] = useState('');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Active channel state
  const [channelDoc, setChannelDoc] = useState<Channel | null>(null);
  const [members, setMembers] = useState<ChannelMember[]>([]);
  const [channelKey, setChannelKey] = useState<CryptoKey | null>(null);
  const [rawMessages, setRawMessages] = useState<EncryptedMessageDoc[]>([]);
  const [messages, setMessages] = useState<DecryptedMessage[]>([]);
  const [keyError, setKeyError] = useState<string | null>(null);

  // Real-time signaling
  const [wsConnected, setWsConnected] = useState(false);
  const [presence, setPresence] = useState<PresenceUser[]>([]);
  const [typingUsers, setTypingUsers] = useState<Map<string, { name: string; ts: number }>>(new Map());
  const [recordingUsers, setRecordingUsers] = useState<Map<string, { name: string; ts: number }>>(new Map());

  // Composer & UI state
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [replyTo, setReplyTo] = useState<DecryptedMessage | null>(null);
  const [draggingFile, setDraggingFile] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [msgSearchOpen, setMsgSearchOpen] = useState(false);
  const [msgSearch, setMsgSearch] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);

  // Modals
  const [showNewChannel, setShowNewChannel] = useState(false);
  const [showNewDirect, setShowNewDirect] = useState(false);
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [inspectMessage, setInspectMessage] = useState<DecryptedMessage | null>(null);

  // Pending invite from URL (?invite=...#secret)
  const pendingInviteRef = useRef<{ inviteId: string; secret: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const lastTypingEmitRef = useRef<number>(0);

  function showNotice(text: string) {
    setToast(text);
    window.setTimeout(() => {
      setToast((curr) => (curr === text ? null : curr));
    }, 3200);
  }

  function toggleTheme() {
    setDark((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle('dark', next);
      try {
        localStorage.setItem('cipherline-theme', next ? 'dark' : 'light');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }

  // Capture invite link fragment before auth flow
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const inviteId = params.get('invite');
    const secret = window.location.hash.replace(/^#/, '').trim();
    if (inviteId && secret) {
      pendingInviteRef.current = {
        inviteId: decodeURIComponent(inviteId),
        secret: decodeURIComponent(secret),
      };
    }
  }, []);

  // Auth listener & key initialization
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        realtime.stop();
        setKeys(null);
        setKeyBackup(null);
        setChannelRefs([]);
        setActiveChannelId(null);
        setChannelDoc(null);
        setMembers([]);
        setMessages([]);
        setRawMessages([]);
        setChannelKey(null);
        return;
      }

      try {
        const { bundle } = await loadOrCreateIdentityKeys(nextUser.uid);
        setKeys(bundle);
        await syncUserProfile(
          nextUser.uid,
          nextUser.displayName || nextUser.email?.split('@')[0] || 'Member',
          nextUser.email || '',
          nextUser.photoURL,
          bundle
        );
        const backup = await getKeyBackup(nextUser.uid);
        setKeyBackup(backup);
        realtime.start(nextUser.displayName || 'Member');
        const dir = await listDirectoryUsers();
        setDirectory(dir);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Unable to initialize encryption keys.');
      }
    });
    return unsub;
  }, []);

  // Handle pending invite once authenticated & keys ready
  useEffect(() => {
    const pending = pendingInviteRef.current;
    if (!pending || !user || !keys) return;
    pendingInviteRef.current = null;

    const profile: UserDirectoryProfile = {
      uid: user.uid,
      displayName: user.displayName || user.email?.split('@')[0] || 'Member',
      photoURL: user.photoURL || undefined,
      publicKeyJwk: keys.publicKeyJwk,
      keyFingerprint: keys.fingerprint,
      discoverable: true,
    };

    joinChannelWithInvite({
      inviteId: pending.inviteId,
      secret: pending.secret,
      userProfile: profile,
      userKeys: keys,
    })
      .then((channelId) => {
        window.history.replaceState({}, '', window.location.pathname);
        setActiveChannelId(channelId);
        showNotice('Joined encrypted channel via invite link.');
      })
      .catch((err) => {
        window.history.replaceState({}, '', window.location.pathname);
        showNotice(err instanceof Error ? err.message : 'Could not join channel.');
      });
  }, [user, keys]);

  // WebSocket event subscription
  useEffect(() => {
    const unsub = realtime.subscribe((ev) => {
      if (ev.type === 'connection:state') {
        setWsConnected(ev.connected);
        return;
      }
      if (!activeChannelId || ev.channelId !== activeChannelId) return;

      if (ev.type === 'presence:sync') {
        setPresence(ev.users);
      } else if (ev.type === 'typing:start') {
        setTypingUsers((prev) => {
          const next = new Map(prev);
          next.set(ev.uid, { name: ev.displayName, ts: Date.now() });
          return next;
        });
      } else if (ev.type === 'typing:stop') {
        setTypingUsers((prev) => {
          const next = new Map(prev);
          next.delete(ev.uid);
          return next;
        });
      } else if (ev.type === 'recording:start') {
        setRecordingUsers((prev) => {
          const next = new Map(prev);
          next.set(ev.uid, { name: ev.displayName, ts: Date.now() });
          return next;
        });
      } else if (ev.type === 'recording:stop') {
        setRecordingUsers((prev) => {
          const next = new Map(prev);
          next.delete(ev.uid);
          return next;
        });
      }
    });
    return unsub;
  }, [activeChannelId]);

  // Clear stale typing / recording flags automatically
  useEffect(() => {
    const id = window.setInterval(() => {
      const now = Date.now();
      setTypingUsers((prev) => {
        let changed = false;
        const next = new Map(prev);
        for (const [k, v] of next.entries()) {
          if (now - v.ts > 4500) {
            next.delete(k);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      setRecordingUsers((prev) => {
        let changed = false;
        const next = new Map(prev);
        for (const [k, v] of next.entries()) {
          if (now - v.ts > 12000) {
            next.delete(k);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 1500);
    return () => window.clearInterval(id);
  }, []);

  // Join/leave WebSocket room for active channel
  useEffect(() => {
    if (!activeChannelId || !user) return;
    setPresence([]);
    setTypingUsers(new Map());
    setRecordingUsers(new Map());
    realtime.joinChannel(activeChannelId);
    return () => {
      realtime.leaveChannel(activeChannelId);
    };
  }, [activeChannelId, user]);

  // Subscribe to user's channel references (sidebar)
  const uid = user?.uid;
  useEffect(() => {
    if (!authReady || !uid) return;
    const path = `users/${uid}/channelRefs`;
    const q = query(collection(db, path), where('userId', '==', uid), limit(60));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as UserChannelRef)
          .sort((a, b) => {
            const ta = a.lastMessageAt?.toMillis() || a.updatedAt?.toMillis() || 0;
            const tb = b.lastMessageAt?.toMillis() || b.updatedAt?.toMillis() || 0;
            return tb - ta;
          });
        setChannelRefs(list);
        setActiveChannelId((curr) => curr ?? (list[0]?.channelId || null));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return unsub;
  }, [authReady, uid]);

  // Subscribe to active channel metadata, members, and encrypted messages
  useEffect(() => {
    if (!authReady || !uid || !activeChannelId) {
      setChannelDoc(null);
      setMembers([]);
      setRawMessages([]);
      setMessages([]);
      setChannelKey(null);
      setKeyError(null);
      return;
    }

    const chPath = `channels/${activeChannelId}`;
    const unsubChannel = onSnapshot(
      doc(db, 'channels', activeChannelId),
      (snap) => {
        if (snap.exists()) setChannelDoc(snap.data() as Channel);
        else setChannelDoc(null);
      },
      (err) => handleFirestoreError(err, OperationType.GET, chPath)
    );

    const memPath = `channels/${activeChannelId}/members`;
    const unsubMembers = onSnapshot(
      query(collection(db, memPath), limit(100)),
      (snap) => {
        setMembers(snap.docs.map((d) => d.data() as ChannelMember));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, memPath)
    );

    const msgPath = `channels/${activeChannelId}/messages`;
    const unsubMsgs = onSnapshot(
      query(collection(db, msgPath), orderBy('createdAt', 'asc'), limitToLast(150)),
      (snap) => {
        setRawMessages(snap.docs.map((d) => d.data() as EncryptedMessageDoc));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, msgPath)
    );

    return () => {
      unsubChannel();
      unsubMembers();
      unsubMsgs();
    };
  }, [authReady, uid, activeChannelId]);

  // Unwrap active channel key using our ECDH private key
  const myMembership = useMemo(
    () => members.find((m) => m.uid === uid) || null,
    [members, uid]
  );

  useEffect(() => {
    if (!activeChannelId || !myMembership || !keys) {
      setChannelKey(null);
      return;
    }
    let active = true;
    setKeyError(null);
    unwrapChannelKeyFromMember(
      myMembership.wrappedChannelKey,
      myMembership.wrapIv,
      keys.privateKey,
      myMembership.wrappedByPublicKeyJwk,
      activeChannelId
    )
      .then((key) => {
        if (active) setChannelKey(key);
      })
      .catch(() => {
        if (active) {
          setChannelKey(null);
          setKeyError(
            'Unable to unwrap this channel key with your current browser key. Restore your backup key if you signed in from a new device.'
          );
        }
      });
    return () => {
      active = false;
    };
  }, [activeChannelId, myMembership?.wrappedChannelKey, myMembership?.wrapIv, keys]);

  // Decrypt message stream in browser memory
  useEffect(() => {
    if (!channelKey || rawMessages.length === 0) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    Promise.all(
      rawMessages.map(async (m): Promise<DecryptedMessage> => {
        try {
          const decrypted = await decryptMessagePayload(channelKey, m.ciphertext, m.iv);
          return { ...m, decrypted };
        } catch {
          return { ...m, decryptError: 'Unable to decrypt message with current key.' };
        }
      })
    ).then((list) => {
      if (!cancelled) setMessages(list);
    });
    return () => {
      cancelled = true;
    };
  }, [channelKey, rawMessages]);

  // Scroll smoothly when new messages arrive
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeChannelId]);

  // Emit recording status over WebSocket
  useEffect(() => {
    if (!activeChannelId) return;
    realtime.sendSignal(isRecording ? 'recording:start' : 'recording:stop', activeChannelId);
  }, [isRecording, activeChannelId]);

  async function refreshDirectory() {
    const dir = await listDirectoryUsers();
    setDirectory(dir);
  }

  async function handleSignIn() {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in failed.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
    } finally {
      setSigningIn(false);
    }
  }

  const myProfile: UserDirectoryProfile | null = useMemo(() => {
    if (!user || !keys) return null;
    return {
      uid: user.uid,
      displayName: user.displayName || user.email?.split('@')[0] || 'Member',
      photoURL: user.photoURL || undefined,
      publicKeyJwk: keys.publicKeyJwk,
      keyFingerprint: keys.fingerprint,
      discoverable: true,
    };
  }, [user, keys]);

  async function handleCreateGroup(
    name: string,
    description: string,
    initialMembers: UserDirectoryProfile[]
  ) {
    if (!myProfile || !keys) return;
    const chId = await createGroupChannel({
      name,
      description,
      creatorProfile: myProfile,
      creatorKeys: keys,
      initialMembers,
    });
    setActiveChannelId(chId);
    setMobileSidebarOpen(false);
  }

  async function handleStartDirect(peer: UserDirectoryProfile) {
    if (!myProfile || !keys) return;
    const chId = await createDirectChannel({
      creatorProfile: myProfile,
      creatorKeys: keys,
      peer,
    });
    setActiveChannelId(chId);
    setMobileSidebarOpen(false);
  }

  function handleDraftChange(val: string) {
    setDraft(val);
    if (!activeChannelId) return;
    const now = Date.now();
    if (val.trim() && now - lastTypingEmitRef.current > 2000) {
      lastTypingEmitRef.current = now;
      realtime.sendSignal('typing:start', activeChannelId);
    }
    if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      realtime.sendSignal('typing:stop', activeChannelId);
    }, 2500);
  }

  async function handleSendText(e?: FormEvent) {
    if (e) e.preventDefault();
    const text = draft.trim();
    if (!text || !activeChannelId || !channelKey || !myProfile || !channelDoc || sending) return;
    setSending(true);
    setDraft('');
    realtime.sendSignal('typing:stop', activeChannelId);
    try {
      await sendEncryptedMessage({
        channelId: activeChannelId,
        channelKey,
        senderProfile: myProfile,
        type: 'text',
        payload: {
          text,
          ...(replyTo
            ? {
                replySender: replyTo.senderName,
                replySnippet:
                  replyTo.decrypted?.text?.slice(0, 80) ||
                  replyTo.decrypted?.file?.fileName ||
                  (replyTo.type === 'voice' ? 'Voice message' : 'Message'),
              }
            : {}),
        },
        keyVersion: channelDoc.keyVersion,
        replyToId: replyTo?.id,
        memberUids: members.map((m) => m.uid),
      });
      setReplyTo(null);
      realtime.sendSignal('message:ping', activeChannelId);
    } catch (err) {
      setDraft(text);
      showNotice(err instanceof Error ? err.message : 'Failed to send message');
    } finally {
      setSending(false);
    }
  }

  async function handleFileUpload(file: File) {
    if (!activeChannelId || !channelKey || !myProfile || !channelDoc) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      showNotice('Files must be 14 MB or smaller.');
      return;
    }
    setUploadingFile(true);
    try {
      const raw = await file.arrayBuffer();
      const { blobId, fileIv, size } = await uploadEncryptedBlob(activeChannelId, channelKey, raw);
      await sendEncryptedMessage({
        channelId: activeChannelId,
        channelKey,
        senderProfile: myProfile,
        type: 'file',
        payload: {
          file: {
            blobId,
            fileName: file.name.slice(0, 120),
            mimeType: file.type || 'application/octet-stream',
            size,
            fileIv,
          },
        },
        keyVersion: channelDoc.keyVersion,
        memberUids: members.map((m) => m.uid),
      });
      realtime.sendSignal('message:ping', activeChannelId);
      showNotice(`Encrypted and sent ${file.name}`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'File encryption/upload failed.');
    } finally {
      setUploadingFile(false);
    }
  }

  async function handleSendVoice(blob: Blob, durationSec: number, peaks: number[]) {
    if (!activeChannelId || !channelKey || !myProfile || !channelDoc) return;
    const raw = await blob.arrayBuffer();
    const { blobId, fileIv, size } = await uploadEncryptedBlob(activeChannelId, channelKey, raw);
    await sendEncryptedMessage({
      channelId: activeChannelId,
      channelKey,
      senderProfile: myProfile,
      type: 'voice',
      payload: {
        voice: {
          blobId,
          mimeType: blob.type || 'audio/webm',
          size,
          fileIv,
          durationSec,
          peaks,
        },
      },
      keyVersion: channelDoc.keyVersion,
      memberUids: members.map((m) => m.uid),
    });
    setIsRecording(false);
    realtime.sendSignal('message:ping', activeChannelId);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFileUpload(file);
  }

  const filteredChannels = useMemo(() => {
    return channelRefs.filter((ref) => {
      if (sidebarFilter !== 'all' && ref.kind !== sidebarFilter) return false;
      if (sidebarSearch.trim() && !ref.name.toLowerCase().includes(sidebarSearch.toLowerCase())) {
        return false;
      }
      return true;
    });
  }, [channelRefs, sidebarFilter, sidebarSearch]);

  const activeChannelRef = channelRefs.find((r) => r.channelId === activeChannelId) || null;
  const activeTitle = activeChannelRef?.name || channelDoc?.name || '';

  const visibleMessages = useMemo(() => {
    if (!msgSearch.trim()) return messages;
    const q = msgSearch.toLowerCase();
    return messages.filter(
      (m) =>
        m.decrypted?.text?.toLowerCase().includes(q) ||
        m.decrypted?.file?.fileName?.toLowerCase().includes(q) ||
        m.senderName.toLowerCase().includes(q)
    );
  }, [messages, msgSearch]);

  const activeTypingNames = Array.from(typingUsers.entries())
    .filter(([id]) => id !== uid)
    .map(([, v]) => v.name);
  const activeRecordingNames = Array.from(recordingUsers.entries())
    .filter(([id]) => id !== uid)
    .map(([, v]) => v.name);

  if (!authReady) {
    return (
      <div className="h-screen flex items-center justify-center bg-white dark:bg-[#0B0F17]">
        <Loader2 className="w-6 h-6 animate-spin text-indigo-600" />
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        onSignIn={() => void handleSignIn()}
        signingIn={signingIn}
        error={authError}
        dark={dark}
        onToggleTheme={toggleTheme}
      />
    );
  }

  return (
    <div className="h-screen w-full flex overflow-hidden bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100">
      {/* Mobile sidebar backdrop */}
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/50 lg:hidden"
          onClick={() => setMobileSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-[276px] shrink-0 h-full border-r border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0F1521] flex flex-col transition-transform duration-200 lg:translate-x-0 ${
          mobileSidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand header */}
        <div className="h-14 px-4 flex items-center justify-between gap-2 shrink-0 border-b border-slate-200 dark:border-slate-800">
          <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            Cipherline
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle dark mode"
              title={dark ? 'Switch to light mode' : 'Switch to dark mode'}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => {
                void refreshDirectory();
                setShowNewChannel(true);
              }}
              aria-label="Create group channel"
              title="New group channel"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                void refreshDirectory();
                setShowNewDirect(true);
              }}
              aria-label="New direct message"
              title="New direct message"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <MessageSquarePlus className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Search & filter */}
        <div className="p-3 space-y-2.5 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={sidebarSearch}
              onChange={(e) => setSidebarSearch(e.target.value)}
              placeholder="Search channels..."
              aria-label="Search channels"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B0F17] pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            />
          </div>

          <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-900">
            {(['all', 'group', 'direct'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setSidebarFilter(f)}
                className={`py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  sidebarFilter === f
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {f === 'all' ? 'All' : f === 'group' ? 'Groups' : 'Direct'}
              </button>
            ))}
          </div>
        </div>

        {/* Channel list */}
        <nav className="flex-1 overflow-y-auto cl-scroll px-2 pb-3 space-y-0.5" aria-label="Channels">
          {filteredChannels.length === 0 ? (
            <div className="px-3 py-8 text-center">
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed mb-3">
                {channelRefs.length === 0
                  ? 'No conversations yet. Create an encrypted group channel to begin.'
                  : 'No matching channels.'}
              </p>
              {channelRefs.length === 0 && (
                <button
                  type="button"
                  onClick={() => {
                    void refreshDirectory();
                    setShowNewChannel(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New channel
                </button>
              )}
            </div>
          ) : (
            filteredChannels.map((ref) => {
              const active = ref.channelId === activeChannelId;
              const timestamp = ref.lastMessageAt?.toDate() || ref.updatedAt?.toDate();
              return (
                <button
                  key={ref.channelId}
                  type="button"
                  onClick={() => {
                    setActiveChannelId(ref.channelId);
                    setMobileSidebarOpen(false);
                    setReplyTo(null);
                  }}
                  className={`w-full px-2.5 py-2.5 rounded-lg flex items-center gap-3 text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-950 dark:text-white'
                      : 'hover:bg-slate-200/50 dark:hover:bg-slate-800/50 text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {ref.kind === 'group' ? (
                    <div
                      className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                        active
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <Hash className="w-4 h-4" />
                    </div>
                  ) : (
                    <Avatar name={ref.name} src={ref.peerPhotoURL} size="md" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold truncate">{ref.name}</span>
                      <span className="text-[10px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                        {formatSidebarTime(timestamp)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5 flex items-center gap-1">
                      <Lock className="w-2.5 h-2.5 shrink-0 opacity-70" />
                      <span className="truncate">{ref.lastMessageLabel || 'Encrypted channel'}</span>
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </nav>

        {/* User footer */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2.5 shrink-0">
          <Avatar name={myProfile?.displayName || 'Member'} src={user.photoURL || undefined} size="sm" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {myProfile?.displayName}
            </p>
            <p className="text-[10px] font-mono tabular-nums text-slate-500 truncate">
              {keys ? keys.fingerprint.slice(0, 14) : 'Loading key...'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowKeyModal(true)}
            aria-label="Identity key and recovery"
            title="Identity key & recovery"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <KeyRound className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => void signOut(auth)}
            aria-label="Sign out"
            title="Sign out"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-red-50 hover:text-red-600 dark:text-slate-400 dark:hover:bg-red-950/40 dark:hover:text-red-400 cursor-pointer shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Conversation Stage */}
      <main
        className="flex-1 min-w-0 h-full flex flex-col relative bg-white dark:bg-[#0B0F17]"
        onDragOver={(e) => {
          if (!activeChannelId) return;
          e.preventDefault();
          setDraggingFile(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDraggingFile(false);
        }}
        onDrop={handleDrop}
      >
        {draggingFile && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-indigo-600/10 dark:bg-indigo-500/15 backdrop-blur-[2px] border-2 border-dashed border-indigo-500 m-3 rounded-2xl pointer-events-none">
            <Upload className="w-10 h-10 text-indigo-600 dark:text-indigo-400 mb-2" />
            <p className="text-sm font-semibold text-indigo-900 dark:text-indigo-200">
              Drop file to encrypt and send
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Encrypted client-side with AES-256-GCM before upload
            </p>
          </div>
        )}

        {/* Channel Header */}
        <header className="h-14 px-4 sm:px-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open channels menu"
              className="lg:hidden w-9 h-9 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            {activeChannelRef ? (
              <div className="min-w-0">
                <h1 className="text-sm font-semibold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                  {activeChannelRef.kind === 'group' && (
                    <Hash className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  )}
                  <span className="truncate">{activeTitle}</span>
                </h1>
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  <Lock className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>End-to-end encrypted</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {members.length || channelDoc?.memberCount || 1}{' '}
                    {(members.length || channelDoc?.memberCount || 1) === 1 ? 'member' : 'members'}
                  </span>
                  {wsConnected && presence.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums text-emerald-600 dark:text-emerald-400">
                        {presence.length} online
                      </span>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <h1 className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                Encrypted workspace
              </h1>
            )}
          </div>

          {activeChannelRef && (
            <div className="flex items-center gap-1 shrink-0">
              {msgSearchOpen ? (
                <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1">
                  <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <input
                    type="text"
                    value={msgSearch}
                    onChange={(e) => setMsgSearch(e.target.value)}
                    placeholder="Filter decrypted..."
                    autoFocus
                    className="w-32 sm:w-44 bg-transparent text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setMsgSearch('');
                      setMsgSearchOpen(false);
                    }}
                    aria-label="Close search"
                    className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setMsgSearchOpen(true)}
                  aria-label="Search messages"
                  title="Search messages"
                  className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Search className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => setDetailsOpen((o) => !o)}
                aria-label="Toggle channel details"
                title="Channel details"
                className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                  detailsOpen
                    ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400'
                    : 'text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                <Info className="w-4 h-4" />
              </button>
            </div>
          )}
        </header>

        {/* Empty workspace state */}
        {!activeChannelRef ? (
          <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
            <div className="w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 flex items-center justify-center text-indigo-600 dark:text-indigo-400 mb-4">
              <Lock className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white mb-2">
              Start an encrypted conversation
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-sm leading-relaxed mb-6">
              Create a group channel for your team or start a direct message. Every message, file,
              and voice note stays encrypted end to end.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  void refreshDirectory();
                  setShowNewChannel(true);
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium cursor-pointer transition-colors"
              >
                <Plus className="w-4 h-4" />
                New group channel
              </button>
              <button
                type="button"
                onClick={() => {
                  void refreshDirectory();
                  setShowNewDirect(true);
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-sm font-medium cursor-pointer transition-colors"
              >
                <MessageSquarePlus className="w-4 h-4" />
                New direct message
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Message Stream */}
            <div className="flex-1 overflow-y-auto cl-scroll px-4 sm:px-6 py-5 space-y-1">
              {keyError && (
                <div className="max-w-lg mx-auto my-8 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 p-4 text-center space-y-3">
                  <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                    {keyError}
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowKeyModal(true)}
                    className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium cursor-pointer"
                  >
                    Open key recovery
                  </button>
                </div>
              )}

              {!keyError && visibleMessages.length === 0 && (
                <div className="max-w-sm mx-auto my-12 text-center">
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {msgSearch
                      ? 'No messages match your search.'
                      : 'This channel is end-to-end encrypted with AES-256-GCM. Send a message, drop a file, or record a voice note.'}
                  </p>
                </div>
              )}

              {visibleMessages.map((msg, idx) => {
                const own = msg.senderId === uid;
                const createdDate = msg.createdAt?.toDate();
                const prev = idx > 0 ? visibleMessages[idx - 1] : null;
                const prevDate = prev?.createdAt?.toDate();
                const showDateSep =
                  createdDate &&
                  (!prevDate ||
                    createdDate.toDateString() !== prevDate.toDateString());
                const grouped =
                  !showDateSep &&
                  prev &&
                  prev.senderId === msg.senderId &&
                  createdDate &&
                  prevDate &&
                  createdDate.getTime() - prevDate.getTime() < 5 * 60 * 1000;
                const member = members.find((m) => m.uid === msg.senderId);
                const canDelete =
                  own || myMembership?.role === 'owner' || myMembership?.role === 'admin';

                return (
                  <div key={msg.id}>
                    {showDateSep && (
                      <div className="flex items-center justify-center my-5">
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 px-3">
                          {formatRelativeDate(createdDate)}
                        </span>
                      </div>
                    )}

                    <div
                      className={`group flex items-end gap-2.5 ${own ? 'justify-end' : 'justify-start'} ${
                        grouped ? 'mt-0.5' : 'mt-4'
                      }`}
                    >
                      {!own && (
                        <div className="w-8 shrink-0">
                          {!grouped && (
                            <Avatar
                              name={msg.senderName}
                              src={member?.photoURL}
                              size="sm"
                            />
                          )}
                        </div>
                      )}

                      <div className={`max-w-[78%] sm:max-w-[66%] flex flex-col ${own ? 'items-end' : 'items-start'}`}>
                        {!own && !grouped && (
                          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1 px-1">
                            {msg.senderName}
                          </span>
                        )}

                        <div className={`flex items-center gap-1.5 ${own ? 'flex-row-reverse' : 'flex-row'}`}>
                          <div
                            className={`rounded-2xl px-3.5 py-2.5 text-[14px] leading-relaxed ${
                              own
                                ? 'bg-indigo-600 text-white rounded-br-md'
                                : 'bg-slate-100 dark:bg-slate-800/90 text-slate-900 dark:text-slate-100 rounded-bl-md'
                            }`}
                          >
                            {msg.decrypted?.replySnippet && (
                              <div
                                className={`mb-2 rounded-lg px-2.5 py-1.5 text-[11px] ${
                                  own
                                    ? 'bg-white/15 text-indigo-100'
                                    : 'bg-white/70 dark:bg-slate-900/60 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                <p className="font-semibold">{msg.decrypted.replySender}</p>
                                <p className="truncate">{msg.decrypted.replySnippet}</p>
                              </div>
                            )}

                            {msg.decryptError ? (
                              <p className="text-xs italic opacity-80">{msg.decryptError}</p>
                            ) : msg.type === 'file' && msg.decrypted?.file && channelKey ? (
                              <FileAttachmentCard
                                meta={msg.decrypted.file}
                                channelKey={channelKey}
                                own={own}
                              />
                            ) : msg.type === 'voice' && msg.decrypted?.voice && channelKey ? (
                              <VoiceMessagePlayer
                                meta={msg.decrypted.voice}
                                channelKey={channelKey}
                                own={own}
                              />
                            ) : (
                              <p className="whitespace-pre-wrap break-words">
                                {msg.decrypted?.text}
                              </p>
                            )}
                          </div>

                          {/* Hover actions */}
                          <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 flex items-center gap-0.5 transition-opacity shrink-0">
                            <button
                              type="button"
                              onClick={() => setReplyTo(msg)}
                              aria-label="Reply"
                              title="Reply"
                              className="w-7 h-7 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Reply className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setInspectMessage(msg)}
                              aria-label="Inspect encryption"
                              title="Inspect ciphertext"
                              className="w-7 h-7 rounded-md flex items-center justify-center text-slate-400 hover:text-indigo-600 hover:bg-slate-100 dark:hover:text-indigo-400 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => void deleteEncryptedMessage(activeChannelId!, msg.id)}
                                aria-label="Delete message"
                                title="Delete message"
                                className="w-7 h-7 rounded-md flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:text-red-400 dark:hover:bg-red-950/40 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        <span className="text-[10px] font-mono tabular-nums text-slate-400 dark:text-slate-500 mt-1 px-1">
                          {formatTime(createdDate)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}

              <div ref={bottomRef} />
            </div>

            {/* Live typing / recording bar */}
            <div className="px-5 h-5 flex items-center text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
              {activeRecordingNames.length > 0 ? (
                <span>
                  {activeRecordingNames.join(', ')}{' '}
                  {activeRecordingNames.length === 1 ? 'is' : 'are'} recording a voice message...
                </span>
              ) : activeTypingNames.length > 0 ? (
                <span>
                  {activeTypingNames.join(', ')} {activeTypingNames.length === 1 ? 'is' : 'are'}{' '}
                  typing...
                </span>
              ) : null}
            </div>

            {/* Toast feedback */}
            {toast && (
              <div className="mx-4 sm:mx-5 mb-2 px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium self-start">
                {toast}
              </div>
            )}

            {/* Composer */}
            <div className="px-4 sm:px-5 pb-4 pt-1 shrink-0">
              {replyTo && (
                <div className="mb-2 flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800/70 text-xs">
                  <div className="min-w-0">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      Replying to {replyTo.senderName}
                    </span>
                    <p className="text-slate-500 dark:text-slate-400 truncate">
                      {replyTo.decrypted?.text ||
                        replyTo.decrypted?.file?.fileName ||
                        (replyTo.type === 'voice' ? 'Voice message' : '')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReplyTo(null)}
                    aria-label="Cancel reply"
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {isRecording ? (
                <VoiceRecorder
                  onSend={handleSendVoice}
                  onCancel={() => setIsRecording(false)}
                />
              ) : (
                <form
                  onSubmit={(e) => void handleSendText(e)}
                  className="flex items-end gap-2 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-[#111827] px-2 py-2 focus-within:ring-2 focus-within:ring-indigo-500/30 transition-shadow"
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void handleFileUpload(file);
                    }}
                  />

                  <button
                    type="button"
                    disabled={!channelKey || uploadingFile}
                    onClick={() => fileInputRef.current?.click()}
                    aria-label="Attach encrypted file"
                    title="Attach file (encrypted before upload)"
                    className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    {uploadingFile ? (
                      <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                    ) : (
                      <Paperclip className="w-4 h-4" />
                    )}
                  </button>

                  <textarea
                    rows={1}
                    value={draft}
                    disabled={!channelKey}
                    onChange={(e) => handleDraftChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSendText();
                      }
                    }}
                    placeholder={
                      channelKey
                        ? `Message ${activeTitle}`
                        : 'Unlocking channel encryption key...'
                    }
                    className="flex-1 min-w-0 max-h-32 resize-none bg-transparent py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none disabled:opacity-50"
                  />

                  {draft.trim().length === 0 ? (
                    <button
                      type="button"
                      disabled={!channelKey}
                      onClick={() => setIsRecording(true)}
                      aria-label="Record voice message"
                      title="Record encrypted voice message"
                      className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 dark:text-slate-400 dark:hover:text-indigo-400 dark:hover:bg-indigo-950/50 disabled:opacity-40 cursor-pointer shrink-0 transition-colors"
                    >
                      <Mic className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={!channelKey || sending}
                      aria-label="Send encrypted message"
                      className="w-9 h-9 rounded-lg flex items-center justify-center bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white cursor-pointer shrink-0 transition-colors"
                    >
                      {sending ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Send className="w-4 h-4" />
                      )}
                    </button>
                  )}
                </form>
              )}
            </div>
          </>
        )}
      </main>

      {/* Right Details Drawer */}
      {detailsOpen && channelDoc && keys && (
        <div className="fixed inset-0 z-40 lg:static lg:inset-auto flex justify-end bg-slate-950/40 lg:bg-transparent">
          <div className="flex-1 lg:hidden" onClick={() => setDetailsOpen(false)} />
          <DetailsDrawer
            channel={channelDoc}
            channelKey={channelKey}
            members={members}
            messages={messages}
            presence={presence}
            myUid={user.uid}
            myKeys={keys}
            directory={directory}
            onClose={() => setDetailsOpen(false)}
            onRefreshDirectory={refreshDirectory}
            onAddMember={async (newUser) => {
              if (!channelKey) return;
              await addMemberToChannel({
                channel: channelDoc,
                channelKey,
                inviterUid: user.uid,
                inviterKeys: keys,
                newMember: newUser,
              });
              showNotice(`Added ${newUser.displayName} to ${channelDoc.name}`);
            }}
            onCreateInvite={async () => {
              if (!channelKey) throw new Error('Channel key not ready');
              const { inviteUrl } = await createEncryptedInvite({
                channel: channelDoc,
                channelKey,
                creatorUid: user.uid,
              });
              return inviteUrl;
            }}
            onLeave={async () => {
              await leaveChannel(user.uid, channelDoc.id);
              setDetailsOpen(false);
              setActiveChannelId(null);
              showNotice(`Left ${channelDoc.name}`);
            }}
            onRemoveMember={async (member) => {
              await removeMember(channelDoc, member);
              showNotice(`Removed ${member.displayName}`);
            }}
          />
        </div>
      )}

      {/* Modals */}
      {showNewChannel && (
        <NewChannelModal
          directory={directory}
          myUid={user.uid}
          onCreate={handleCreateGroup}
          onClose={() => setShowNewChannel(false)}
        />
      )}

      {showNewDirect && (
        <NewDirectModal
          directory={directory}
          myUid={user.uid}
          onStartDirect={handleStartDirect}
          onClose={() => setShowNewDirect(false)}
        />
      )}

      {showKeyModal && keys && (
        <KeyBackupModal
          uid={user.uid}
          keys={keys}
          existingBackup={keyBackup}
          onSaveBackup={async (passphrase) => {
            await saveKeyBackup(user.uid, keys, passphrase);
            const updated = await getKeyBackup(user.uid);
            setKeyBackup(updated);
          }}
          onRestoredKeys={async (restored) => {
            setKeys(restored);
            if (myProfile) {
              await syncUserProfile(
                user.uid,
                myProfile.displayName,
                user.email || '',
                user.photoURL,
                restored
              );
            }
          }}
          onClose={() => setShowKeyModal(false)}
        />
      )}

      {inspectMessage && (
        <InspectMessageModal
          message={inspectMessage}
          onClose={() => setInspectMessage(null)}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <CipherlineWorkspace />
    </ErrorBoundary>
  );
}
