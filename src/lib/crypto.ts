/**
 * Cipherline End-to-End Encryption Layer (Web Crypto API)
 *
 * - Identity keys: ECDH P-256 stored locally in IndexedDB.
 * - Channel keys: Random 256-bit AES-GCM symmetric keys.
 * - Key wrapping: ECDH(senderPriv, recipientPub) -> HKDF-SHA256 -> AES-GCM-256.
 * - Messages & file/voice metadata: AES-GCM-256 with fresh 12-byte IV per message.
 * - File & voice binary payloads: AES-GCM-256 encrypted in browser before upload.
 * - Invite links: Random secret in URL #fragment; SHA-256(secret) indexes Firestore doc.
 * - Optional key backup: PBKDF2-SHA256 + AES-GCM-256 encrypted private key JWK.
 */

import type { DecryptedPayload, PublicJwk } from '../types/chat';

const DB_NAME = 'cipherline-keystore';
const STORE_NAME = 'keys';

export interface IdentityKeyBundle {
  publicKeyJwk: PublicJwk;
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  fingerprint: string;
}

export function arrayBufferToBase64(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function sanitizePublicJwk(jwk: JsonWebKey): PublicJwk {
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.x || !jwk.y) {
    throw new Error('Invalid ECDH P-256 public key JWK');
  }
  return { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y };
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const buf = new Uint8Array(data).buffer;
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return bytesToHex(new Uint8Array(digest));
}

export async function computeKeyFingerprint(pubJwk: PublicJwk): Promise<string> {
  const canonical = JSON.stringify({ crv: pubJwk.crv, kty: pubJwk.kty, x: pubJwk.x, y: pubJwk.y });
  const hex = await sha256Hex(canonical);
  return hex
    .slice(0, 32)
    .toUpperCase()
    .match(/.{1,4}/g)!
    .join(' ');
}

export async function computeSafetyNumber(jwkA: PublicJwk, jwkB: PublicJwk): Promise<string> {
  const canonicalA = `${jwkA.x}:${jwkA.y}`;
  const canonicalB = `${jwkB.x}:${jwkB.y}`;
  const ordered = [canonicalA, canonicalB].sort().join('|');
  const hex = await sha256Hex(ordered);
  return hex
    .slice(0, 24)
    .toUpperCase()
    .match(/.{1,4}/g)!
    .join(' ');
}

// --- IndexedDB Key Storage ---
function openKeyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await openKeyDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openKeyDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

interface StoredKeyRecord {
  publicKeyJwk: PublicJwk;
  privateKeyJwk: JsonWebKey;
  fingerprint: string;
}

export async function generateIdentityKeys(): Promise<IdentityKeyBundle> {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const publicKeyJwk = sanitizePublicJwk(await crypto.subtle.exportKey('jwk', keyPair.publicKey));
  const fingerprint = await computeKeyFingerprint(publicKeyJwk);
  return {
    publicKeyJwk,
    privateKey: keyPair.privateKey,
    publicKey: keyPair.publicKey,
    fingerprint,
  };
}

export async function loadOrCreateIdentityKeys(uid: string): Promise<{
  bundle: IdentityKeyBundle;
  createdNew: boolean;
}> {
  const storageKey = `identity:${uid}`;
  const stored = await idbGet<StoredKeyRecord>(storageKey);
  if (stored?.publicKeyJwk && stored?.privateKeyJwk) {
    const privateKey = await crypto.subtle.importKey(
      'jwk',
      stored.privateKeyJwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits']
    );
    const publicKey = await crypto.subtle.importKey(
      'jwk',
      stored.publicKeyJwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      []
    );
    const fingerprint = stored.fingerprint || (await computeKeyFingerprint(stored.publicKeyJwk));
    return {
      bundle: {
        publicKeyJwk: sanitizePublicJwk(stored.publicKeyJwk),
        privateKey,
        publicKey,
        fingerprint,
      },
      createdNew: false,
    };
  }

  const bundle = await generateIdentityKeys();
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', bundle.privateKey);
  await idbSet<StoredKeyRecord>(storageKey, {
    publicKeyJwk: bundle.publicKeyJwk,
    privateKeyJwk,
    fingerprint: bundle.fingerprint,
  });
  return { bundle, createdNew: true };
}

export async function saveIdentityKeys(uid: string, privateKeyJwk: JsonWebKey): Promise<IdentityKeyBundle> {
  const privateKey = await crypto.subtle.importKey(
    'jwk',
    privateKeyJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const publicKeyJwk = sanitizePublicJwk({
    kty: 'EC',
    crv: 'P-256',
    x: privateKeyJwk.x,
    y: privateKeyJwk.y,
  });
  const publicKey = await crypto.subtle.importKey(
    'jwk',
    publicKeyJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    []
  );
  const fingerprint = await computeKeyFingerprint(publicKeyJwk);
  await idbSet<StoredKeyRecord>(`identity:${uid}`, {
    publicKeyJwk,
    privateKeyJwk,
    fingerprint,
  });
  return { publicKeyJwk, privateKey, publicKey, fingerprint };
}

// --- Zero-Knowledge Passphrase Key Backup ---
const BACKUP_ITERATIONS = 250000;

async function deriveBackupKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptKeyBackup(privateKey: CryptoKey, passphrase: string) {
  const privateJwk = await crypto.subtle.exportKey('jwk', privateKey);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const backupKey = await deriveBackupKey(passphrase, salt, BACKUP_ITERATIONS);
  const encoded = new TextEncoder().encode(JSON.stringify(privateJwk));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, backupKey, encoded);
  return {
    wrappedPrivateKey: arrayBufferToBase64(cipher),
    salt: arrayBufferToBase64(salt),
    iv: arrayBufferToBase64(iv),
    iterations: BACKUP_ITERATIONS,
  };
}

export async function decryptKeyBackup(
  wrappedPrivateKey: string,
  saltB64: string,
  ivB64: string,
  iterations: number,
  passphrase: string
): Promise<JsonWebKey> {
  const salt = base64ToBytes(saltB64);
  const iv = base64ToBytes(ivB64);
  const backupKey = await deriveBackupKey(passphrase, salt, iterations);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    backupKey,
    base64ToBytes(wrappedPrivateKey)
  );
  return JSON.parse(new TextDecoder().decode(plainBuf)) as JsonWebKey;
}

// --- Channel Symmetric Key (AES-256-GCM) ---
export async function generateChannelKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

async function derivePairwiseWrapKey(
  myPrivateKey: CryptoKey,
  peerPublicKeyJwk: PublicJwk,
  channelId: string
): Promise<CryptoKey> {
  const peerPub = await crypto.subtle.importKey(
    'jwk',
    sanitizePublicJwk(peerPublicKeyJwk),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: peerPub },
    myPrivateKey,
    256
  );
  const hkdfKey = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode(`cipherline-channel-wrap:${channelId}`),
      info: new TextEncoder().encode('aes-256-gcm-key-wrap'),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function wrapChannelKeyForMember(
  channelKey: CryptoKey,
  myPrivateKey: CryptoKey,
  recipientPublicKeyJwk: PublicJwk,
  channelId: string
): Promise<{ wrappedChannelKey: string; wrapIv: string }> {
  const rawKey = await crypto.subtle.exportKey('raw', channelKey);
  const wrapKey = await derivePairwiseWrapKey(myPrivateKey, recipientPublicKeyJwk, channelId);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrapKey, rawKey);
  return {
    wrappedChannelKey: arrayBufferToBase64(encrypted),
    wrapIv: arrayBufferToBase64(iv),
  };
}

export async function unwrapChannelKeyFromMember(
  wrappedChannelKey: string,
  wrapIv: string,
  myPrivateKey: CryptoKey,
  wrappedByPublicKeyJwk: PublicJwk,
  channelId: string
): Promise<CryptoKey> {
  const wrapKey = await derivePairwiseWrapKey(myPrivateKey, wrappedByPublicKeyJwk, channelId);
  const rawKey = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(wrapIv) },
    wrapKey,
    base64ToBytes(wrappedChannelKey)
  );
  return crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);
}

// --- Invite Secret Key Wrapping ---
export function generateInviteSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return arrayBufferToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function deriveInviteWrapKey(secret: string, channelId: string): Promise<CryptoKey> {
  const hkdfKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    'HKDF',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode(`cipherline-invite:${channelId}`),
      info: new TextEncoder().encode('invite-aes-256-gcm'),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function wrapChannelKeyForInvite(
  channelKey: CryptoKey,
  secret: string,
  channelId: string
): Promise<{ inviteId: string; wrappedChannelKey: string; wrapIv: string }> {
  const inviteId = await sha256Hex(secret);
  const wrapKey = await deriveInviteWrapKey(secret, channelId);
  const rawKey = await crypto.subtle.exportKey('raw', channelKey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrapKey, rawKey);
  return {
    inviteId,
    wrappedChannelKey: arrayBufferToBase64(encrypted),
    wrapIv: arrayBufferToBase64(iv),
  };
}

export async function unwrapChannelKeyFromInvite(
  wrappedChannelKey: string,
  wrapIv: string,
  secret: string,
  channelId: string
): Promise<CryptoKey> {
  const wrapKey = await deriveInviteWrapKey(secret, channelId);
  const rawKey = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(wrapIv) },
    wrapKey,
    base64ToBytes(wrappedChannelKey)
  );
  return crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);
}

// --- Message Payload Encryption ---
export async function encryptMessagePayload(
  channelKey: CryptoKey,
  payload: DecryptedPayload
): Promise<{ ciphertext: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, channelKey, encoded);
  return {
    ciphertext: arrayBufferToBase64(encrypted),
    iv: arrayBufferToBase64(iv),
  };
}

export async function decryptMessagePayload(
  channelKey: CryptoKey,
  ciphertext: string,
  iv: string
): Promise<DecryptedPayload> {
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(iv) },
    channelKey,
    base64ToBytes(ciphertext)
  );
  return JSON.parse(new TextDecoder().decode(plainBuf)) as DecryptedPayload;
}

// --- Binary File & Voice Blob Encryption ---
export async function encryptBinaryBlob(
  channelKey: CryptoKey,
  data: ArrayBuffer
): Promise<{ encryptedBytes: Uint8Array<ArrayBuffer>; fileIv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, channelKey, data);
  return {
    encryptedBytes: new Uint8Array(encrypted),
    fileIv: arrayBufferToBase64(iv),
  };
}

export async function decryptBinaryBlob(
  channelKey: CryptoKey,
  encryptedBytes: ArrayBuffer,
  fileIv: string
): Promise<ArrayBuffer> {
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(fileIv) },
    channelKey,
    encryptedBytes
  );
}
