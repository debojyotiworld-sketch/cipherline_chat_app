import { auth } from './firebase';
import { decryptBinaryBlob, encryptBinaryBlob } from './crypto';

async function getBearerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in to transfer encrypted files.');
  return user.getIdToken();
}

export async function uploadEncryptedBlob(
  channelId: string,
  channelKey: CryptoKey,
  rawData: ArrayBuffer
): Promise<{ blobId: string; fileIv: string; size: number }> {
  const { encryptedBytes, fileIv } = await encryptBinaryBlob(channelKey, rawData);
  const token = await getBearerToken();

  const res = await fetch('/api/blobs', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/octet-stream',
      'X-Channel-Id': channelId,
    },
    body: encryptedBytes,
  });

  if (!res.ok) {
    let msg = 'Failed to upload encrypted file.';
    try {
      const err = await res.json();
      if (err?.error) msg = err.error;
    } catch {
      // ignore parse error
    }
    throw new Error(msg);
  }

  const data = (await res.json()) as { blobId: string; size: number };
  return { blobId: data.blobId, fileIv, size: rawData.byteLength };
}

const decryptedObjectUrlCache = new Map<string, string>();

export async function downloadAndDecryptBlob(
  blobId: string,
  fileIv: string,
  mimeType: string,
  channelKey: CryptoKey
): Promise<{ objectUrl: string; blob: Blob }> {
  const cachedKey = `${blobId}:${fileIv}`;
  const token = await getBearerToken();
  const res = await fetch(`/api/blobs/${encodeURIComponent(blobId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error('Encrypted attachment could not be downloaded.');
  }
  const encryptedBytes = await res.arrayBuffer();
  const plainBytes = await decryptBinaryBlob(channelKey, encryptedBytes, fileIv);
  const safeMime = mimeType && !mimeType.includes('html') && !mimeType.includes('svg')
    ? mimeType
    : 'application/octet-stream';
  const blob = new Blob([plainBytes], { type: safeMime });
  const existingUrl = decryptedObjectUrlCache.get(cachedKey);
  if (existingUrl) {
    return { objectUrl: existingUrl, blob };
  }
  const objectUrl = URL.createObjectURL(blob);
  decryptedObjectUrlCache.set(cachedKey, objectUrl);
  return { objectUrl, blob };
}

export async function deleteEncryptedBlob(blobId: string): Promise<void> {
  const token = await getBearerToken();
  await fetch(`/api/blobs/${encodeURIComponent(blobId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => {});
}
