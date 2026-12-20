import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Load Firebase projectId from firebase-applet-config.json
const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
let firebaseProjectId = process.env.FIREBASE_PROJECT_ID || '';
if (fs.existsSync(configPath)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    if (typeof parsed.projectId === 'string' && parsed.projectId.length > 0) {
      firebaseProjectId = parsed.projectId;
    }
  } catch {
    // Keep env fallback
  }
}

const JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

interface VerifiedUser {
  uid: string;
  email?: string;
  name?: string;
}

async function verifyFirebaseIdToken(token: string): Promise<VerifiedUser | null> {
  if (!token || typeof token !== 'string' || !firebaseProjectId) return null;
  try {
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: `https://securetoken.google.com/${firebaseProjectId}`,
      audience: firebaseProjectId,
      algorithms: ['RS256'],
    });
    const uid = typeof payload.sub === 'string' ? payload.sub : '';
    if (!uid) return null;
    return {
      uid,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      name: typeof payload.name === 'string' ? payload.name : undefined,
    };
  } catch {
    return null;
  }
}

// Persistent encrypted blob store (strictly confined inside ./data/blobs)
const DATA_DIR = path.resolve(__dirname, 'data');
const BLOB_DIR = path.resolve(DATA_DIR, 'blobs');
const META_DIR = path.resolve(DATA_DIR, 'blob-meta');
fs.mkdirSync(BLOB_DIR, { recursive: true });
fs.mkdirSync(META_DIR, { recursive: true });

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_BLOB_BYTES = 15 * 1024 * 1024; // 15 MB ciphertext limit

function safeResolveIn(baseDir: string, filename: string): string | null {
  const resolved = path.resolve(baseDir, filename);
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  return resolved;
}

interface AuthedRequest extends Request {
  user?: VerifiedUser;
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const user = await verifyFirebaseIdToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired auth token' });
    return;
  }
  req.user = user;
  next();
}

const app = express();
app.disable('x-powered-by');

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'cipherline' });
});

// Upload encrypted binary blob (server only sees ciphertext bytes)
app.post(
  '/api/blobs',
  requireAuth,
  express.raw({ type: 'application/octet-stream', limit: MAX_BLOB_BYTES }),
  (req: AuthedRequest, res: Response) => {
    const channelId = String(req.headers['x-channel-id'] || '').trim();
    if (!SAFE_ID_REGEX.test(channelId)) {
      res.status(400).json({ error: 'Valid X-Channel-Id header required' });
      return;
    }
    const body = req.body;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      res.status(400).json({ error: 'Encrypted binary payload required' });
      return;
    }
    if (body.length > MAX_BLOB_BYTES) {
      res.status(413).json({ error: 'Encrypted blob exceeds 15 MB limit' });
      return;
    }

    const blobId = crypto.randomUUID();
    const blobPath = safeResolveIn(BLOB_DIR, `${blobId}.bin`);
    const metaPath = safeResolveIn(META_DIR, `${blobId}.json`);
    if (!blobPath || !metaPath) {
      res.status(500).json({ error: 'Storage path error' });
      return;
    }

    const meta = {
      blobId,
      channelId,
      uploaderUid: req.user!.uid,
      size: body.length,
      createdAt: Date.now(),
    };

    try {
      fs.writeFileSync(blobPath, body);
      fs.writeFileSync(metaPath, JSON.stringify(meta));
      res.status(201).json({ blobId, size: body.length });
    } catch {
      res.status(500).json({ error: 'Failed to store encrypted blob' });
    }
  }
);

// Download encrypted binary blob (authenticated)
app.get('/api/blobs/:blobId', requireAuth, (req: AuthedRequest, res: Response) => {
  const blobId = String(req.params.blobId || '');
  if (!UUID_REGEX.test(blobId)) {
    res.status(400).json({ error: 'Invalid blob identifier' });
    return;
  }
  const blobPath = safeResolveIn(BLOB_DIR, `${blobId}.bin`);
  if (!blobPath || !fs.existsSync(blobPath)) {
    res.status(404).json({ error: 'Encrypted blob not found' });
    return;
  }
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(blobPath);
});

// Delete encrypted blob (uploader only)
app.delete('/api/blobs/:blobId', requireAuth, (req: AuthedRequest, res: Response) => {
  const blobId = String(req.params.blobId || '');
  if (!UUID_REGEX.test(blobId)) {
    res.status(400).json({ error: 'Invalid blob identifier' });
    return;
  }
  const blobPath = safeResolveIn(BLOB_DIR, `${blobId}.bin`);
  const metaPath = safeResolveIn(META_DIR, `${blobId}.json`);
  if (!blobPath || !metaPath || !fs.existsSync(metaPath)) {
    res.status(404).json({ error: 'Encrypted blob not found' });
    return;
  }
  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
    if (meta.uploaderUid !== req.user!.uid) {
      res.status(403).json({ error: 'Only the uploader may delete this blob' });
      return;
    }
    if (fs.existsSync(blobPath)) fs.unlinkSync(blobPath);
    fs.unlinkSync(metaPath);
    res.json({ deleted: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete blob' });
  }
});

// Error handler for payload-too-large etc.
app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
  if (err && err.status === 413) {
    res.status(413).json({ error: 'Payload exceeds 15 MB limit' });
    return;
  }
  res.status(500).json({ error: 'Internal server error' });
});

async function startServer() {
  const server = http.createServer(app);

  // Real-time WebSocket relay for presence, typing, recording indicators, and instant sync pings
  const wss = new WebSocketServer({ server, path: '/ws' });

  interface ClientSession {
    ws: WebSocket;
    uid: string;
    displayName: string;
    channels: Set<string>;
    isAlive: boolean;
  }

  const sessions = new Map<WebSocket, ClientSession>();
  const channelRooms = new Map<string, Set<WebSocket>>();

  function getRoomPresence(channelId: string): Array<{ uid: string; displayName: string }> {
    const room = channelRooms.get(channelId);
    if (!room) return [];
    const seen = new Map<string, string>();
    for (const sock of room) {
      const s = sessions.get(sock);
      if (s) seen.set(s.uid, s.displayName);
    }
    return Array.from(seen.entries()).map(([uid, displayName]) => ({ uid, displayName }));
  }

  function broadcastToRoom(channelId: string, payload: Record<string, unknown>, exclude?: WebSocket) {
    const room = channelRooms.get(channelId);
    if (!room) return;
    const raw = JSON.stringify(payload);
    for (const sock of room) {
      if (sock === exclude) continue;
      if (sock.readyState === WebSocket.OPEN) {
        sock.send(raw);
      }
    }
  }

  function broadcastPresence(channelId: string) {
    broadcastToRoom(channelId, {
      type: 'presence:sync',
      channelId,
      users: getRoomPresence(channelId),
    });
  }

  function removeSocket(ws: WebSocket) {
    const session = sessions.get(ws);
    if (!session) return;
    for (const channelId of session.channels) {
      const room = channelRooms.get(channelId);
      if (room) {
        room.delete(ws);
        if (room.size === 0) {
          channelRooms.delete(channelId);
        } else {
          broadcastPresence(channelId);
        }
      }
    }
    sessions.delete(ws);
  }

  wss.on('connection', (ws) => {
    const authTimeout = setTimeout(() => {
      if (!sessions.has(ws)) {
        ws.close(4001, 'Auth timeout');
      }
    }, 8000);

    ws.on('pong', () => {
      const session = sessions.get(ws);
      if (session) session.isAlive = true;
    });

    ws.on('message', async (data) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(data.toString('utf-8'));
      } catch {
        return;
      }

      const type = typeof msg.type === 'string' ? msg.type : '';

      if (type === 'auth') {
        const token = typeof msg.token === 'string' ? msg.token : '';
        const displayName =
          typeof msg.displayName === 'string' && msg.displayName.trim()
            ? msg.displayName.trim().slice(0, 80)
            : 'Member';
        const verified = await verifyFirebaseIdToken(token);
        if (!verified) {
          ws.send(JSON.stringify({ type: 'auth:error', message: 'Invalid token' }));
          ws.close(4003, 'Unauthorized');
          return;
        }
        clearTimeout(authTimeout);
        sessions.set(ws, {
          ws,
          uid: verified.uid,
          displayName,
          channels: new Set(),
          isAlive: true,
        });
        ws.send(JSON.stringify({ type: 'auth:ok', uid: verified.uid }));
        return;
      }

      const session = sessions.get(ws);
      if (!session) return;

      const channelId = typeof msg.channelId === 'string' ? msg.channelId : '';
      if (!SAFE_ID_REGEX.test(channelId)) return;

      if (type === 'channel:join') {
        let room = channelRooms.get(channelId);
        if (!room) {
          room = new Set();
          channelRooms.set(channelId, room);
        }
        room.add(ws);
        session.channels.add(channelId);
        broadcastPresence(channelId);
        return;
      }

      if (type === 'channel:leave') {
        const room = channelRooms.get(channelId);
        if (room) {
          room.delete(ws);
          if (room.size === 0) channelRooms.delete(channelId);
          else broadcastPresence(channelId);
        }
        session.channels.delete(channelId);
        return;
      }

      if (!session.channels.has(channelId)) return;

      if (
        type === 'typing:start' ||
        type === 'typing:stop' ||
        type === 'recording:start' ||
        type === 'recording:stop' ||
        type === 'message:ping' ||
        type === 'channel:updated'
      ) {
        broadcastToRoom(
          channelId,
          {
            type,
            channelId,
            uid: session.uid,
            displayName: session.displayName,
            ts: Date.now(),
          },
          ws
        );
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      removeSocket(ws);
    });

    ws.on('error', () => {
      clearTimeout(authTimeout);
      removeSocket(ws);
    });
  });

  const heartbeat = setInterval(() => {
    for (const [ws, session] of sessions.entries()) {
      if (!session.isAlive) {
        removeSocket(ws);
        ws.terminate();
        continue;
      }
      session.isAlive = false;
      ws.ping();
    }
  }, 30000);

  wss.on('close', () => clearInterval(heartbeat));

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Cipherline server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
