import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  deleteDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  encryptKeyBackup,
  encryptMessagePayload,
  generateChannelKey,
  generateInviteSecret,
  sanitizePublicJwk,
  unwrapChannelKeyFromInvite,
  wrapChannelKeyForInvite,
  wrapChannelKeyForMember,
  type IdentityKeyBundle,
} from './crypto';
import type {
  Channel,
  ChannelInvite,
  ChannelMember,
  DecryptedPayload,
  MessageType,
  UserDirectoryProfile,
  UserKeyBackup,
} from '../types/chat';

function makeId(prefix: string): string {
  const raw = crypto.randomUUID().replace(/-/g, '');
  return `${prefix}_${raw.slice(0, 20)}`;
}

export async function syncUserProfile(
  uid: string,
  displayName: string,
  email: string,
  photoURL: string | null,
  keys: IdentityKeyBundle
): Promise<void> {
  const safeName = (displayName || email.split('@')[0] || 'Member').trim().slice(0, 80);
  const userPath = `users/${uid}`;
  const publicData: Record<string, unknown> = {
    uid,
    displayName: safeName,
    publicKeyJwk: sanitizePublicJwk(keys.publicKeyJwk),
    keyFingerprint: keys.fingerprint,
    discoverable: true,
    updatedAt: serverTimestamp(),
  };
  if (photoURL && photoURL.startsWith('https://')) {
    publicData.photoURL = photoURL.slice(0, 500);
  }

  try {
    await setDoc(doc(db, 'users', uid), publicData, { merge: false });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }

  // Isolate email in owner-only private/account
  const accountRef = doc(db, 'users', uid, 'private', 'account');
  try {
    const existingAccount = await getDoc(accountRef);
    if (existingAccount.exists()) {
      await updateDoc(accountRef, {
        email: email.slice(0, 254),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(accountRef, {
        uid,
        email: email.slice(0, 254),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/private/account`);
  }
}

export async function listDirectoryUsers(): Promise<UserDirectoryProfile[]> {
  try {
    const q = query(collection(db, 'users'), where('discoverable', '==', true), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserDirectoryProfile);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'users');
  }
}

export async function getKeyBackup(uid: string): Promise<UserKeyBackup | null> {
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'keyBackup'));
    return snap.exists() ? (snap.data() as UserKeyBackup) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}/private/keyBackup`);
  }
}

export async function saveKeyBackup(
  uid: string,
  keys: IdentityKeyBundle,
  passphrase: string
): Promise<void> {
  const encrypted = await encryptKeyBackup(keys.privateKey, passphrase);
  try {
    await setDoc(doc(db, 'users', uid, 'private', 'keyBackup'), {
      uid,
      wrappedPrivateKey: encrypted.wrappedPrivateKey,
      salt: encrypted.salt,
      iv: encrypted.iv,
      iterations: encrypted.iterations,
      keyFingerprint: keys.fingerprint,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/private/keyBackup`);
  }
}

export async function createGroupChannel(params: {
  name: string;
  description: string;
  creatorProfile: UserDirectoryProfile;
  creatorKeys: IdentityKeyBundle;
  initialMembers: UserDirectoryProfile[];
}): Promise<string> {
  const { name, description, creatorProfile, creatorKeys, initialMembers } = params;
  const channelId = makeId('grp');
  const channelKey = await generateChannelKey();
  const uniquePeers = initialMembers.filter((m) => m.uid !== creatorProfile.uid);

  const batch = writeBatch(db);
  batch.set(doc(db, 'channels', channelId), {
    id: channelId,
    name: name.trim().slice(0, 80),
    description: description.trim().slice(0, 240),
    kind: 'group',
    createdBy: creatorProfile.uid,
    memberCount: 1 + uniquePeers.length,
    keyVersion: 1,
    lastMessageLabel: 'Channel created',
    lastMessageAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Creator wrapped key
  const ownerWrap = await wrapChannelKeyForMember(
    channelKey,
    creatorKeys.privateKey,
    creatorKeys.publicKeyJwk,
    channelId
  );
  const ownerMember: Record<string, unknown> = {
    uid: creatorProfile.uid,
    role: 'owner',
    displayName: creatorProfile.displayName.slice(0, 80),
    publicKeyJwk: sanitizePublicJwk(creatorKeys.publicKeyJwk),
    keyFingerprint: creatorKeys.fingerprint,
    wrappedChannelKey: ownerWrap.wrappedChannelKey,
    wrapIv: ownerWrap.wrapIv,
    wrappedByUid: creatorProfile.uid,
    wrappedByPublicKeyJwk: sanitizePublicJwk(creatorKeys.publicKeyJwk),
    joinedAt: serverTimestamp(),
  };
  if (creatorProfile.photoURL) ownerMember.photoURL = creatorProfile.photoURL.slice(0, 500);
  batch.set(doc(db, 'channels', channelId, 'members', creatorProfile.uid), ownerMember);

  batch.set(doc(db, 'users', creatorProfile.uid, 'channelRefs', channelId), {
    userId: creatorProfile.uid,
    channelId,
    name: name.trim().slice(0, 80),
    kind: 'group',
    role: 'owner',
    lastMessageLabel: 'Channel created',
    lastMessageAt: serverTimestamp(),
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  for (const peer of uniquePeers) {
    const peerWrap = await wrapChannelKeyForMember(
      channelKey,
      creatorKeys.privateKey,
      peer.publicKeyJwk,
      channelId
    );
    const peerMember: Record<string, unknown> = {
      uid: peer.uid,
      role: 'member',
      displayName: peer.displayName.slice(0, 80),
      publicKeyJwk: sanitizePublicJwk(peer.publicKeyJwk),
      keyFingerprint: peer.keyFingerprint,
      wrappedChannelKey: peerWrap.wrappedChannelKey,
      wrapIv: peerWrap.wrapIv,
      wrappedByUid: creatorProfile.uid,
      wrappedByPublicKeyJwk: sanitizePublicJwk(creatorKeys.publicKeyJwk),
      joinedAt: serverTimestamp(),
    };
    if (peer.photoURL) peerMember.photoURL = peer.photoURL.slice(0, 500);
    batch.set(doc(db, 'channels', channelId, 'members', peer.uid), peerMember);

    batch.set(doc(db, 'users', peer.uid, 'channelRefs', channelId), {
      userId: peer.uid,
      channelId,
      name: name.trim().slice(0, 80),
      kind: 'group',
      role: 'member',
      lastMessageLabel: 'Channel created',
      lastMessageAt: serverTimestamp(),
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `channels/${channelId}`);
  }
  return channelId;
}

export async function createDirectChannel(params: {
  creatorProfile: UserDirectoryProfile;
  creatorKeys: IdentityKeyBundle;
  peer: UserDirectoryProfile;
}): Promise<string> {
  const { creatorProfile, creatorKeys, peer } = params;
  const pairIds = [creatorProfile.uid, peer.uid].sort();
  const channelId = `dm_${pairIds[0].slice(0, 18)}_${pairIds[1].slice(0, 18)}`;

  // Check if DM ref already exists
  const existingRef = await getDoc(doc(db, 'users', creatorProfile.uid, 'channelRefs', channelId));
  if (existingRef.exists()) {
    return channelId;
  }

  const channelKey = await generateChannelKey();
  const batch = writeBatch(db);

  batch.set(doc(db, 'channels', channelId), {
    id: channelId,
    name: `${creatorProfile.displayName} & ${peer.displayName}`.slice(0, 80),
    description: 'End-to-end encrypted direct conversation',
    kind: 'direct',
    createdBy: creatorProfile.uid,
    memberCount: 2,
    keyVersion: 1,
    lastMessageLabel: 'Channel created',
    lastMessageAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const myWrap = await wrapChannelKeyForMember(
    channelKey,
    creatorKeys.privateKey,
    creatorKeys.publicKeyJwk,
    channelId
  );
  const myMember: Record<string, unknown> = {
    uid: creatorProfile.uid,
    role: 'owner',
    displayName: creatorProfile.displayName.slice(0, 80),
    publicKeyJwk: sanitizePublicJwk(creatorKeys.publicKeyJwk),
    keyFingerprint: creatorKeys.fingerprint,
    wrappedChannelKey: myWrap.wrappedChannelKey,
    wrapIv: myWrap.wrapIv,
    wrappedByUid: creatorProfile.uid,
    wrappedByPublicKeyJwk: sanitizePublicJwk(creatorKeys.publicKeyJwk),
    joinedAt: serverTimestamp(),
  };
  if (creatorProfile.photoURL) myMember.photoURL = creatorProfile.photoURL.slice(0, 500);
  batch.set(doc(db, 'channels', channelId, 'members', creatorProfile.uid), myMember);

  const peerWrap = await wrapChannelKeyForMember(
    channelKey,
    creatorKeys.privateKey,
    peer.publicKeyJwk,
    channelId
  );
  const peerMember: Record<string, unknown> = {
    uid: peer.uid,
    role: 'member',
    displayName: peer.displayName.slice(0, 80),
    publicKeyJwk: sanitizePublicJwk(peer.publicKeyJwk),
    keyFingerprint: peer.keyFingerprint,
    wrappedChannelKey: peerWrap.wrappedChannelKey,
    wrapIv: peerWrap.wrapIv,
    wrappedByUid: creatorProfile.uid,
    wrappedByPublicKeyJwk: sanitizePublicJwk(creatorKeys.publicKeyJwk),
    joinedAt: serverTimestamp(),
  };
  if (peer.photoURL) peerMember.photoURL = peer.photoURL.slice(0, 500);
  batch.set(doc(db, 'channels', channelId, 'members', peer.uid), peerMember);

  const myRef: Record<string, unknown> = {
    userId: creatorProfile.uid,
    channelId,
    name: peer.displayName.slice(0, 80),
    kind: 'direct',
    role: 'owner',
    peerUid: peer.uid,
    lastMessageLabel: 'Channel created',
    lastMessageAt: serverTimestamp(),
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (peer.photoURL) myRef.peerPhotoURL = peer.photoURL.slice(0, 500);
  batch.set(doc(db, 'users', creatorProfile.uid, 'channelRefs', channelId), myRef);

  const peerRef: Record<string, unknown> = {
    userId: peer.uid,
    channelId,
    name: creatorProfile.displayName.slice(0, 80),
    kind: 'direct',
    role: 'member',
    peerUid: creatorProfile.uid,
    lastMessageLabel: 'Channel created',
    lastMessageAt: serverTimestamp(),
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (creatorProfile.photoURL) peerRef.peerPhotoURL = creatorProfile.photoURL.slice(0, 500);
  batch.set(doc(db, 'users', peer.uid, 'channelRefs', channelId), peerRef);

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `channels/${channelId}`);
  }
  return channelId;
}

export async function addMemberToChannel(params: {
  channel: Channel;
  channelKey: CryptoKey;
  inviterUid: string;
  inviterKeys: IdentityKeyBundle;
  newMember: UserDirectoryProfile;
}): Promise<void> {
  const { channel, channelKey, inviterUid, inviterKeys, newMember } = params;
  const wrapped = await wrapChannelKeyForMember(
    channelKey,
    inviterKeys.privateKey,
    newMember.publicKeyJwk,
    channel.id
  );
  const batch = writeBatch(db);
  const memberDoc: Record<string, unknown> = {
    uid: newMember.uid,
    role: 'member',
    displayName: newMember.displayName.slice(0, 80),
    publicKeyJwk: sanitizePublicJwk(newMember.publicKeyJwk),
    keyFingerprint: newMember.keyFingerprint,
    wrappedChannelKey: wrapped.wrappedChannelKey,
    wrapIv: wrapped.wrapIv,
    wrappedByUid: inviterUid,
    wrappedByPublicKeyJwk: sanitizePublicJwk(inviterKeys.publicKeyJwk),
    joinedAt: serverTimestamp(),
  };
  if (newMember.photoURL) memberDoc.photoURL = newMember.photoURL.slice(0, 500);

  batch.set(doc(db, 'channels', channel.id, 'members', newMember.uid), memberDoc);
  batch.set(doc(db, 'users', newMember.uid, 'channelRefs', channel.id), {
    userId: newMember.uid,
    channelId: channel.id,
    name: channel.name,
    kind: channel.kind,
    role: 'member',
    lastMessageLabel: 'Member joined',
    lastMessageAt: serverTimestamp(),
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'channels', channel.id), {
    memberCount: channel.memberCount + 1,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `channels/${channel.id}/members/${newMember.uid}`);
  }
}

export async function createEncryptedInvite(params: {
  channel: Channel;
  channelKey: CryptoKey;
  creatorUid: string;
}): Promise<{ inviteUrl: string; inviteId: string }> {
  const { channel, channelKey, creatorUid } = params;
  const secret = generateInviteSecret();
  const { inviteId, wrappedChannelKey, wrapIv } = await wrapChannelKeyForInvite(
    channelKey,
    secret,
    channel.id
  );
  try {
    await setDoc(doc(db, 'invites', inviteId), {
      id: inviteId,
      channelId: channel.id,
      channelName: channel.name,
      wrappedChannelKey,
      wrapIv,
      createdBy: creatorUid,
      revoked: false,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `invites/${inviteId}`);
  }
  const url = `${window.location.origin}${window.location.pathname}?invite=${encodeURIComponent(inviteId)}#${encodeURIComponent(secret)}`;
  return { inviteUrl: url, inviteId };
}

export async function joinChannelWithInvite(params: {
  inviteId: string;
  secret: string;
  userProfile: UserDirectoryProfile;
  userKeys: IdentityKeyBundle;
}): Promise<string> {
  const { inviteId, secret, userProfile, userKeys } = params;
  const inviteSnap = await getDoc(doc(db, 'invites', inviteId));
  if (!inviteSnap.exists()) {
    throw new Error('This invite link is invalid or has been deleted.');
  }
  const invite = inviteSnap.data() as ChannelInvite;
  if (invite.revoked) {
    throw new Error('This invite link has been revoked.');
  }

  // Decrypt the channel key locally using the fragment secret
  const channelKey = await unwrapChannelKeyFromInvite(
    invite.wrappedChannelKey,
    invite.wrapIv,
    secret,
    invite.channelId
  );

  // Check if already a member
  const refSnap = await getDoc(doc(db, 'users', userProfile.uid, 'channelRefs', invite.channelId));
  if (refSnap.exists()) {
    return invite.channelId;
  }

  // Re-wrap channel key under our own ECDH key
  const selfWrap = await wrapChannelKeyForMember(
    channelKey,
    userKeys.privateKey,
    userKeys.publicKeyJwk,
    invite.channelId
  );

  const memberDoc: Record<string, unknown> = {
    uid: userProfile.uid,
    role: 'member',
    displayName: userProfile.displayName.slice(0, 80),
    publicKeyJwk: sanitizePublicJwk(userKeys.publicKeyJwk),
    keyFingerprint: userKeys.fingerprint,
    wrappedChannelKey: selfWrap.wrappedChannelKey,
    wrapIv: selfWrap.wrapIv,
    wrappedByUid: userProfile.uid,
    wrappedByPublicKeyJwk: sanitizePublicJwk(userKeys.publicKeyJwk),
    inviteId: invite.id,
    joinedAt: serverTimestamp(),
  };
  if (userProfile.photoURL) memberDoc.photoURL = userProfile.photoURL.slice(0, 500);

  const batch = writeBatch(db);
  batch.set(doc(db, 'channels', invite.channelId, 'members', userProfile.uid), memberDoc);
  batch.set(doc(db, 'users', userProfile.uid, 'channelRefs', invite.channelId), {
    userId: userProfile.uid,
    channelId: invite.channelId,
    name: invite.channelName,
    kind: 'group',
    role: 'member',
    lastMessageLabel: 'Member joined',
    lastMessageAt: serverTimestamp(),
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `channels/${invite.channelId}/members/${userProfile.uid}`);
  }
  return invite.channelId;
}

export async function sendEncryptedMessage(params: {
  channelId: string;
  channelKey: CryptoKey;
  senderProfile: UserDirectoryProfile;
  type: MessageType;
  payload: DecryptedPayload;
  keyVersion: number;
  replyToId?: string;
  memberUids: string[];
}): Promise<string> {
  const { channelId, channelKey, senderProfile, type, payload, keyVersion, replyToId, memberUids } =
    params;
  const messageId = makeId('msg');
  const { ciphertext, iv } = await encryptMessagePayload(channelKey, payload);

  const previewLabel =
    type === 'file'
      ? 'Encrypted file'
      : type === 'voice'
        ? 'Encrypted voice note'
        : 'Encrypted message';

  const msgDoc: Record<string, unknown> = {
    id: messageId,
    channelId,
    senderId: senderProfile.uid,
    senderName: senderProfile.displayName.slice(0, 80),
    type,
    ciphertext,
    iv,
    keyVersion,
    createdAt: serverTimestamp(),
  };
  if (replyToId) msgDoc.replyToId = replyToId;

  const batch = writeBatch(db);
  batch.set(doc(db, 'channels', channelId, 'messages', messageId), msgDoc);
  batch.update(doc(db, 'channels', channelId), {
    lastMessageLabel: previewLabel,
    lastMessageAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Update sidebar preview refs (cap batch writes safely)
  for (const uid of memberUids.slice(0, 40)) {
    batch.update(doc(db, 'users', uid, 'channelRefs', channelId), {
      lastMessageLabel: previewLabel,
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `channels/${channelId}/messages/${messageId}`);
  }
  return messageId;
}

export async function deleteEncryptedMessage(channelId: string, messageId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'channels', channelId, 'messages', messageId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `channels/${channelId}/messages/${messageId}`);
  }
}

export async function leaveChannel(uid: string, channelId: string): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'channels', channelId, 'members', uid));
  batch.delete(doc(db, 'users', uid, 'channelRefs', channelId));
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `channels/${channelId}/members/${uid}`);
  }
}

export async function removeMember(channel: Channel, member: ChannelMember): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'channels', channel.id, 'members', member.uid));
  batch.delete(doc(db, 'users', member.uid, 'channelRefs', channel.id));
  if (channel.memberCount > 1) {
    batch.update(doc(db, 'channels', channel.id), {
      memberCount: channel.memberCount - 1,
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `channels/${channel.id}/members/${member.uid}`);
  }
}
