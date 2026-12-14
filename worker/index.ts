import { RoomSettings } from '../shared/protocol';
import { GameRoomDO } from './GameRoomDO';
import { MatchmakerDO, sanitizeRoomId } from './MatchmakerDO';

export { GameRoomDO, MatchmakerDO };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    // 1. Health check
    if (pathname === '/api/health') {
      return Response.json({ ok: true, service: 'ironyard-heroes', modes: ['ffa', 'tdm', 'practice'] });
    }

    // 2. Active public rooms list from MatchmakerDO
    if (pathname === '/api/rooms' && request.method === 'GET') {
      const mm = env.MATCHMAKER.getByName('global');
      const rooms = await mm.listRooms();
      return Response.json({ rooms });
    }

    // 3. Quick Play matchmaking (assigns open public room or creates one)
    if (pathname === '/api/matchmaker/quickplay' && request.method === 'POST') {
      let mode: 'ffa' | 'tdm' = 'ffa';
      try {
        const body = (await request.json()) as { mode?: string };
        if (body?.mode === 'tdm') mode = 'tdm';
      } catch {
        // Optional body
      }
      const mm = env.MATCHMAKER.getByName('global');
      const result = await mm.quickPlay(mode);
      return Response.json(result);
    }

    // 4. Create / Join custom Room ID with custom RoomSettings
    if (pathname === '/api/matchmaker/create' && request.method === 'POST') {
      let requestedId: string | undefined;
      let settings: Partial<RoomSettings> | undefined;
      try {
        const body = (await request.json()) as { roomId?: string; settings?: Partial<RoomSettings> };
        if (typeof body?.roomId === 'string' && body.roomId.trim().length > 0) {
          requestedId = body.roomId;
        }
        if (body?.settings && typeof body.settings === 'object') {
          settings = body.settings;
        }
      } catch {
        // Optional body
      }
      const mm = env.MATCHMAKER.getByName('global');
      const result = await mm.createRoom(requestedId, settings);
      return Response.json(result);
    }

    // 5. Same-origin WebSocket upgrade to authoritative GameRoomDO
    if (pathname.startsWith('/ws/room/')) {
      const rawRoomId = decodeURIComponent(pathname.slice('/ws/room/'.length).split('/')[0] || '');
      const roomId = sanitizeRoomId(rawRoomId);
      const roomStub = env.GAME_ROOM.getByName(roomId);

      // Attach canonical roomId on URL so GameRoomDO knows its public code
      const forwardUrl = new URL(request.url);
      forwardUrl.searchParams.set('roomId', roomId);
      const forwardReq = new Request(forwardUrl.toString(), request);
      return roomStub.fetch(forwardReq);
    }

    // 6. Serve built Vite static frontend via Workers Assets binding
    return env.ASSETS.fetch(request);
  }
} satisfies ExportedHandler<Env>;
