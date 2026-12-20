import { auth } from './firebase';
import type { PresenceUser } from '../types/chat';

export type RealtimeEvent =
  | { type: 'presence:sync'; channelId: string; users: PresenceUser[] }
  | { type: 'typing:start'; channelId: string; uid: string; displayName: string; ts: number }
  | { type: 'typing:stop'; channelId: string; uid: string; displayName: string; ts: number }
  | { type: 'recording:start'; channelId: string; uid: string; displayName: string; ts: number }
  | { type: 'recording:stop'; channelId: string; uid: string; displayName: string; ts: number }
  | { type: 'message:ping'; channelId: string; uid: string; displayName: string; ts: number }
  | { type: 'channel:updated'; channelId: string; uid: string; displayName: string; ts: number }
  | { type: 'connection:state'; connected: boolean };

type EventListener = (event: RealtimeEvent) => void;

class RealtimeClient {
  private ws: WebSocket | null = null;
  private listeners = new Set<EventListener>();
  private joinedChannels = new Set<string>();
  private displayName = 'Member';
  private reconnectTimer: number | null = null;
  private reconnectAttempts = 0;
  private shouldRun = false;
  private authed = false;
  public connected = false;

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: RealtimeEvent) {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  start(displayName: string) {
    this.displayName = displayName || 'Member';
    this.shouldRun = true;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    void this.connect();
  }

  stop() {
    this.shouldRun = false;
    this.authed = false;
    this.connected = false;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.emit({ type: 'connection:state', connected: false });
  }

  joinChannel(channelId: string) {
    this.joinedChannels.add(channelId);
    if (this.ws?.readyState === WebSocket.OPEN && this.authed) {
      this.ws.send(JSON.stringify({ type: 'channel:join', channelId }));
    }
  }

  leaveChannel(channelId: string) {
    this.joinedChannels.delete(channelId);
    if (this.ws?.readyState === WebSocket.OPEN && this.authed) {
      this.ws.send(JSON.stringify({ type: 'channel:leave', channelId }));
    }
  }

  sendSignal(
    type: 'typing:start' | 'typing:stop' | 'recording:start' | 'recording:stop' | 'message:ping' | 'channel:updated',
    channelId: string
  ) {
    if (this.ws?.readyState === WebSocket.OPEN && this.authed) {
      this.ws.send(JSON.stringify({ type, channelId }));
    }
  }

  private async connect() {
    const user = auth.currentUser;
    if (!user || !this.shouldRun) return;

    let token: string;
    try {
      token = await user.getIdToken();
    } catch {
      this.scheduleReconnect();
      return;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    this.ws = ws;

    ws.onopen = () => {
      this.reconnectAttempts = 0;
      ws.send(
        JSON.stringify({
          type: 'auth',
          token,
          displayName: this.displayName,
        })
      );
    };

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(String(evt.data));
        if (msg.type === 'auth:ok') {
          this.authed = true;
          this.connected = true;
          this.emit({ type: 'connection:state', connected: true });
          for (const chId of this.joinedChannels) {
            ws.send(JSON.stringify({ type: 'channel:join', channelId: chId }));
          }
          return;
        }
        if (msg.type === 'auth:error') {
          this.authed = false;
          this.connected = false;
          this.emit({ type: 'connection:state', connected: false });
          return;
        }
        this.emit(msg as RealtimeEvent);
      } catch {
        // ignore malformed packets
      }
    };

    ws.onclose = () => {
      this.authed = false;
      this.connected = false;
      this.ws = null;
      this.emit({ type: 'connection:state', connected: false });
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      ws.close();
    };
  }

  private scheduleReconnect() {
    if (!this.shouldRun || this.reconnectTimer !== null) return;
    const delay = Math.min(10000, 1000 * Math.pow(1.5, this.reconnectAttempts++));
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }
}

export const realtime = new RealtimeClient();
