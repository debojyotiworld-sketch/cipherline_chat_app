import type { Timestamp } from 'firebase/firestore';

export interface PublicJwk {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
}

export interface UserDirectoryProfile {
  uid: string;
  displayName: string;
  photoURL?: string;
  publicKeyJwk: PublicJwk;
  keyFingerprint: string;
  discoverable: boolean;
  updatedAt?: Timestamp;
}

export interface UserKeyBackup {
  uid: string;
  wrappedPrivateKey: string;
  salt: string;
  iv: string;
  iterations: number;
  keyFingerprint: string;
  updatedAt?: Timestamp;
}

export type ChannelKind = 'group' | 'direct';
export type MemberRole = 'owner' | 'admin' | 'member';
export type MessageType = 'text' | 'file' | 'voice' | 'system';

export interface Channel {
  id: string;
  name: string;
  description: string;
  kind: ChannelKind;
  createdBy: string;
  memberCount: number;
  keyVersion: number;
  lastMessageAt?: Timestamp;
  lastMessageLabel?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ChannelMember {
  uid: string;
  role: MemberRole;
  displayName: string;
  photoURL?: string;
  publicKeyJwk: PublicJwk;
  keyFingerprint: string;
  wrappedChannelKey: string;
  wrapIv: string;
  wrappedByUid: string;
  wrappedByPublicKeyJwk: PublicJwk;
  inviteId?: string;
  joinedAt?: Timestamp;
}

export interface UserChannelRef {
  userId: string;
  channelId: string;
  name: string;
  kind: ChannelKind;
  role: MemberRole;
  peerUid?: string;
  peerPhotoURL?: string;
  lastMessageLabel?: string;
  lastMessageAt?: Timestamp;
  joinedAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface EncryptedMessageDoc {
  id: string;
  channelId: string;
  senderId: string;
  senderName: string;
  type: MessageType;
  ciphertext: string;
  iv: string;
  keyVersion: number;
  replyToId?: string;
  createdAt?: Timestamp;
  editedAt?: Timestamp;
}

export interface FileAttachmentMeta {
  blobId: string;
  fileName: string;
  mimeType: string;
  size: number;
  fileIv: string;
}

export interface VoiceMessageMeta {
  blobId: string;
  mimeType: string;
  size: number;
  fileIv: string;
  durationSec: number;
  peaks: number[];
}

export interface DecryptedPayload {
  text?: string;
  file?: FileAttachmentMeta;
  voice?: VoiceMessageMeta;
  replySnippet?: string;
  replySender?: string;
}

export interface DecryptedMessage extends EncryptedMessageDoc {
  decrypted?: DecryptedPayload;
  decryptError?: string;
}

export interface ChannelInvite {
  id: string;
  channelId: string;
  channelName: string;
  wrappedChannelKey: string;
  wrapIv: string;
  createdBy: string;
  revoked: boolean;
  createdAt?: Timestamp;
}

export interface PresenceUser {
  uid: string;
  displayName: string;
}
