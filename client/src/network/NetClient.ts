import { HeroId } from '../../../shared/heroes';
import {
  ClientMessage,
  RoomBrowserEntry,
  RoomSettings,
  ServerMessage
} from '../../../shared/protocol';
import { PrimaryWeaponId } from '../../../shared/weapons';

export interface NetClientCallbacks {
  onOpen?: () => void;
  onMessage: (msg: ServerMessage) => void;
  onClose?: (reason: string) => void;
}

export class NetClient {
  private ws: WebSocket | null = null;
  private pingTimer: number | null = null;
  private serverOffsetMs = 0;
  private offsetInitialized = false;
  private readonly clientId: string;
  public rttMs = 20;
  public connected = false;
  public roomId = '';

  constructor() {
    this.clientId = this.getOrCreateClientId();
  }

  private getOrCreateClientId(): string {
    try {
      let cid = window.sessionStorage.getItem('ironyard_cid');
      if (!cid || cid.length < 6) {
        cid =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
            : `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        window.sessionStorage.setItem('ironyard_cid', cid);
      }
      return cid;
    } catch {
      return `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    }
  }

  public async fetchRooms(): Promise<RoomBrowserEntry[]> {
    const res = await fetch('/api/rooms', { method: 'GET' });
    if (!res.ok) throw new Error(`Room list failed (${res.status})`);
    const data = (await res.json()) as { rooms?: RoomBrowserEntry[] };
    return Array.isArray(data.rooms) ? data.rooms : [];
  }

  public async quickPlay(mode: 'ffa' | 'tdm' = 'ffa'): Promise<{ roomId: string; created: boolean; settings?: RoomSettings }> {
    const res = await fetch('/api/matchmaker/quickplay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode })
    });
    if (!res.ok) throw new Error(`Matchmaker failed (${res.status})`);
    return (await res.json()) as { roomId: string; created: boolean; settings?: RoomSettings };
  }

  public async createOrJoinRoom(
    roomId?: string,
    settings?: Partial<RoomSettings>
  ): Promise<{ roomId: string; settings?: RoomSettings }> {
    const res = await fetch('/api/matchmaker/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId, settings })
    });
    if (!res.ok) throw new Error(`Create room failed (${res.status})`);
    return (await res.json()) as { roomId: string; settings?: RoomSettings };
  }

  public connect(
    roomId: string,
    nickname: string,
    heroId: HeroId,
    primaryWeapon: PrimaryWeaponId,
    callbacks: NetClientCallbacks,
    settings?: Partial<RoomSettings>
  ): void {
    this.disconnect();
    this.roomId = roomId;
    this.offsetInitialized = false;

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({
      name: nickname,
      hero: heroId,
      weapon: primaryWeapon,
      cid: this.clientId
    });
    if (settings) {
      if (settings.mode) params.set('mode', settings.mode);
      if (settings.scoreLimit) params.set('scoreLimit', String(settings.scoreLimit));
      if (typeof settings.botsEnabled === 'boolean') params.set('bots', settings.botsEnabled ? '1' : '0');
      if (settings.botDifficulty) params.set('diff', settings.botDifficulty);
      if (typeof settings.isPrivate === 'boolean') params.set('priv', settings.isPrivate ? '1' : '0');
    }

    const url = `${proto}//${window.location.host}/ws/room/${encodeURIComponent(roomId)}?${params.toString()}`;

    const ws = new WebSocket(url);
    this.ws = ws;

    ws.addEventListener('open', () => {
      if (this.ws !== ws) return;
      this.connected = true;
      this.send({ type: 'join', name: nickname, heroId, primaryWeapon });
      this.send({ type: 'ping', clientTime: Date.now(), rttMs: this.rttMs });
      this.pingTimer = window.setInterval(() => {
        this.send({ type: 'ping', clientTime: Date.now(), rttMs: this.rttMs });
      }, 2000);
      callbacks.onOpen?.();
    });

    ws.addEventListener('message', (ev) => {
      if (this.ws !== ws) return;
      if (typeof ev.data !== 'string') return;
      try {
        const msg = JSON.parse(ev.data) as ServerMessage;
        if (msg.type === 'pong') {
          const now = Date.now();
          const rtt = Math.max(1, now - msg.clientTime);
          this.rttMs = Math.round(this.rttMs * 0.7 + rtt * 0.3);
          const sampleOffset = msg.serverTime + rtt * 0.5 - now;
          this.serverOffsetMs = this.offsetInitialized
            ? this.serverOffsetMs * 0.8 + sampleOffset * 0.2
            : sampleOffset;
          this.offsetInitialized = true;
        } else if (msg.type === 'welcome' || msg.type === 'snapshot') {
          if (!this.offsetInitialized) {
            this.serverOffsetMs = msg.serverTime - Date.now();
            this.offsetInitialized = true;
          }
        }
        callbacks.onMessage(msg);
      } catch {
        // Ignore malformed frame
      }
    });

    ws.addEventListener('close', (ev) => {
      if (this.ws !== ws) return;
      const wasConnected = this.connected;
      this.cleanup();
      callbacks.onClose?.(ev.reason || (wasConnected ? 'Disconnected from room' : 'Unable to connect to room'));
    });

    ws.addEventListener('error', () => {
      // Handled by close
    });
  }

  public send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public getEstimatedServerTime(): number {
    return Date.now() + this.serverOffsetMs;
  }

  public disconnect(): void {
    const ws = this.ws;
    this.cleanup();
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      ws.close(1000, 'Client left room');
    }
  }

  private cleanup(): void {
    this.connected = false;
    this.ws = null;
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}
