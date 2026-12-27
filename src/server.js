// Networking: connects phones to Rooms. Game rules belong in game.js.
import { randomInt } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import QRCode from 'qrcode';
import { Server } from 'socket.io';
import { GameError, Room } from './game.js';

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O, they look like 1 and 0
const EMPTY_ROOM_MS = 30 * 60_000;
const MAX_ROOMS = 200;

// What phones can do. To add an action, write a method in game.js and list it here.
const ACTIONS = {
  settings: (room, id, d) => room.updateSettings(id, d.changes),
  addTask: (room, id, d) => room.addTask(id, d.name),
  removeTask: (room, id, d) => room.removeTask(id, d.taskId),
  kick: (room, id, d) => room.kick(id, d.playerId),
  start: (room, id) => room.start(id),
  position: (room, id, d) => room.updatePosition(id, d),
  kill: (room, id, d) => room.kill(id, d.playerId),
  completeTask: (room, id, d) => room.completeTask(id, d.taskId),
  report: (room, id, d) => room.report(id, d.playerId),
  emergency: (room, id) => room.emergency(id),
  startVoting: (room, id) => room.startVoting(id),
  vote: (room, id, d) => room.vote(id, d.playerId),
  resume: (room, id) => room.resume(id),
  playAgain: (room, id) => room.playAgain(id),
  leave: (room, id) => room.remove(id),
};

export function createGameServer() {
  const app = express();
  app.set('trust proxy', true); // so links say https:// behind a tunnel or host
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));
  app.get('/qr/:code', async (req, res) => {
    const link = `${req.protocol}://${req.get('host')}/?room=${encodeURIComponent(req.params.code)}`;
    res.type('svg').send(await QRCode.toString(link, { type: 'svg', margin: 1 }));
  });

  const http = createServer(app);
  const io = new Server(http);
  const rooms = new Map();

  function newRoom() {
    if (rooms.size >= MAX_ROOMS) throw new GameError('Too many games are running');
    let code;
    do code = Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
    while (rooms.has(code));
    const room = new Room(code);
    rooms.set(code, room);
    return room;
  }

  /** Send each phone its own view, but only if something changed. */
  function sync(room) {
    for (const socket of io.sockets.sockets.values()) {
      if (socket.data.room !== room) continue;
      if (!room.players.has(socket.data.playerId)) {
        socket.data = {};
        socket.emit('removed');
        continue;
      }
      const view = room.viewFor(socket.data.playerId);
      const json = JSON.stringify(view);
      if (json === socket.data.lastView) continue;
      socket.data.lastView = json;
      socket.emit('state', { now: Date.now(), view });
    }
  }

  io.on('connection', (socket) => {
    // Runs a handler and always answers with {ok: true, ...} or {ok: false, error}.
    const handle = (event, fn) =>
      socket.on(event, (data, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        try {
          reply({ ok: true, ...fn(data ?? {}) });
        } catch (err) {
          if (!(err instanceof GameError)) console.error(err);
          reply({ ok: false, error: err instanceof GameError ? err.message : 'Something went wrong' });
        }
      });

    function enter(room, player) {
      // If this player is open somewhere else, the newest screen wins.
      for (const other of io.sockets.sockets.values()) {
        if (other !== socket && other.data.playerId === player.id) {
          other.data = {};
          other.emit('removed');
        }
      }
      socket.data = { room, playerId: player.id };
      sync(room);
      return { code: room.code, token: player.token };
    }

    handle('create', ({ name }) => {
      if (socket.data.room) throw new GameError('You are already in a game');
      const room = newRoom();
      try {
        return enter(room, room.join(name));
      } catch (err) {
        rooms.delete(room.code);
        throw err;
      }
    });

    handle('join', ({ code, name, token }) => {
      if (socket.data.room) throw new GameError('You are already in a game');
      const room = rooms.get(String(code ?? '').trim().toUpperCase());
      if (!room) throw new GameError('No game has that code');
      return enter(room, token ? room.reconnect(token) : room.join(name));
    });

    handle('act', ({ type, ...data }) => {
      const { room, playerId } = socket.data;
      if (!room) throw new GameError('You are not in a game');
      if (!Object.hasOwn(ACTIONS, type)) throw new GameError('Unknown action');
      ACTIONS[type](room, playerId, data);
      if (type !== 'position') sync(room); // positions go out on the next tick
    });

    socket.on('disconnect', () => {
      const { room, playerId } = socket.data;
      if (!room) return;
      room.disconnect(playerId);
      sync(room);
    });
  });

  const timer = setInterval(() => {
    for (const room of rooms.values()) {
      room.tick();
      sync(room);
      const players = [...room.players.values()];
      const abandoned = players.every((p) => !p.connected && Date.now() - p.lastSeen > EMPTY_ROOM_MS);
      if (abandoned) rooms.delete(room.code);
    }
  }, 1000);
  http.on('close', () => clearInterval(timer));

  return { http, io, rooms };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  createGameServer().http.listen(port, () => {
    console.log(`Game running at http://localhost:${port}`);
    console.log('To play on phones, run "npm run share" in a second terminal.');
  });
}
