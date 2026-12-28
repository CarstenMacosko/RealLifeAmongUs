// Networking: connects phones to one Room. Game rules belong in game.js.
// This is a Cloudflare Durable Object: a tiny server that runs once per game.
import { DurableObject } from 'cloudflare:workers';
import { GameError, Room } from './game.js';

const KEEP_EMPTY_GAME_MS = 30 * 60_000;
const SILENT_PHONE_MS = 45_000; // phones ping every 15 seconds
const MAX_MESSAGE_LENGTH = 4000;

// What phones can do. To add an action, write a method in game.js and list it here.
const ACTIONS = {
  settings: (room, id, d) => room.updateSettings(id, d.changes),
  addTask: (room, id, d) => room.addTask(id, d.name, d.location),
  setTaskLocation: (room, id, d) => room.setTaskLocation(id, d.taskId, d.location),
  removeTask: (room, id, d) => room.removeTask(id, d.taskId),
  kick: (room, id, d) => room.kick(id, d.playerId),
  start: (room, id) => room.start(id),
  mic: (room, id, d) => room.setMic(id, d.on),
  scan: (room, id) => room.startScan(id),
  scanReport: (room, id, d) => room.scanReport(id, d),
  kill: (room, id, d) => room.kill(id, d.playerId),
  tag: (room, id, d) => room.tag(id, d.playerId),
  answerKill: (room, id, d) => room.answerKill(id, d.wasTagged),
  completeTask: (room, id, d) => room.completeTask(id, d.taskId),
  report: (room, id, d) => room.report(id, d.playerId),
  imDead: (room, id) => room.imDead(id),
  startVoting: (room, id) => room.startVoting(id),
  vote: (room, id, d) => room.vote(id, d.playerId),
  resume: (room, id) => room.resume(id),
  playAgain: (room, id) => room.playAgain(id),
  leave: (room, id) => room.remove(id),
};

export class GameServer extends DurableObject {
  /** Open connections: socket -> { playerId, lastView, lastHeard } */
  phones = new Map();
  room = null;
  timer = null;

  constructor(ctx, env) {
    super(ctx, env);
    // If Cloudflare restarted us, pick up the saved game. Phones rejoin by themselves.
    ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get('room');
      if (saved) this.room = Room.load(saved);
    });
  }

  exists() {
    return this.room !== null;
  }

  // We use plain WebSockets instead of the hibernating kind, because the game
  // clock runs every second while anyone is connected, so it never sleeps.
  fetch(request) {
    const code = new URL(request.url).pathname.split('/')[2];
    const [client, socket] = Object.values(new WebSocketPair());
    socket.accept();
    this.phones.set(socket, { playerId: null, lastView: null, lastHeard: Date.now() });
    socket.addEventListener('message', (e) => this.onMessage(socket, code, e.data));
    socket.addEventListener('close', () => this.drop(socket));
    socket.addEventListener('error', () => this.drop(socket));
    this.timer ??= setInterval(() => this.tick(), 1000);
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Messages look like { id, event, data }. Every one is answered with { id, reply }. */
  onMessage(socket, code, text) {
    const phone = this.phones.get(socket);
    if (!phone) return;
    phone.lastHeard = Date.now();
    let message;
    try {
      if (typeof text !== 'string' || text.length > MAX_MESSAGE_LENGTH) throw new Error('bad size');
      message = JSON.parse(text);
      if (typeof message?.event !== 'string') throw new Error('bad shape');
    } catch {
      return this.drop(socket);
    }

    let reply;
    try {
      reply = { ok: true, ...this.handle(phone, code, message.event, message.data ?? {}) };
    } catch (err) {
      if (!(err instanceof GameError)) console.error(err);
      reply = { ok: false, error: err instanceof GameError ? err.message : 'Something went wrong' };
    }
    this.send(socket, { id: message.id, reply });
    if (message.event !== 'ping') {
      this.save();
      this.sync();
    }
  }

  handle(phone, code, event, data) {
    if (event === 'ping') return { now: Date.now() }; // phones set their clocks by this
    if (event === 'act') {
      if (!this.room || !phone.playerId) throw new GameError('You are not in a game');
      if (!Object.hasOwn(ACTIONS, data.type)) throw new GameError('Unknown action');
      ACTIONS[data.type](this.room, phone.playerId, data);
      if (data.type === 'scan') this.sendScan();
      return {};
    }
    if (event !== 'create' && event !== 'join') throw new GameError('Unknown message');
    if (phone.playerId) throw new GameError('You are already in a game');

    let player;
    if (event === 'create') {
      if (this.room) throw new GameError('Please try again');
      const room = new Room(code);
      room.usePrivateLocations(this.privateLocations());
      player = room.join(data.name); // throws if the name is bad
      this.room = room;
    } else {
      if (!this.room) throw new GameError('No game has that code');
      player = data.token ? this.room.reconnect(data.token) : this.room.join(data.name);
    }
    // If this player is open somewhere else, the newest screen wins.
    for (const [other, { playerId }] of this.phones) {
      if (playerId === player.id) {
        this.send(other, { event: 'removed' });
        this.phones.delete(other);
        other.close(1000, 'Opened somewhere else');
      }
    }
    phone.playerId = player.id;
    return { code, token: player.token };
  }

  /** A Cloudflare secret, so names of family members stay out of the public code. */
  privateLocations() {
    try {
      return JSON.parse(this.env.PRIVATE_LOCATIONS || '{}');
    } catch {
      console.error('PRIVATE_LOCATIONS is not valid JSON');
      return {};
    }
  }

  /** Tell the phones in a scan when to chirp. Their screens don't show it. */
  sendScan() {
    const { id, killerId, sound, plan, startsAt } = this.room.scan;
    for (const [socket, { playerId }] of this.phones) {
      const isHunter = playerId === killerId;
      const chirpAt = isHunter ? plan.hunter : plan.targets[playerId];
      if (!chirpAt) continue;
      this.send(socket, {
        event: 'scan',
        data: { id, sound, startsAt, chirpAt, seconds: plan.seconds, role: isHunter ? 'hunter' : 'target' },
      });
    }
  }

  send(socket, message) {
    try {
      socket.send(JSON.stringify(message));
    } catch {
      // Already closed. The close event or the next tick cleans it up.
    }
  }

  /** Send each phone its own view, but only if something changed. */
  sync() {
    if (!this.room) return;
    for (const [socket, phone] of this.phones) {
      if (!phone.playerId) continue;
      if (!this.room.players.has(phone.playerId)) {
        phone.playerId = null;
        this.send(socket, { event: 'removed' });
        continue;
      }
      const view = this.room.viewFor(phone.playerId);
      const json = JSON.stringify(view);
      if (json === phone.lastView) continue;
      phone.lastView = json;
      this.send(socket, { event: 'state', data: { now: Date.now(), view } });
    }
  }

  drop(socket) {
    const phone = this.phones.get(socket);
    if (!phone) return;
    this.phones.delete(socket);
    try {
      socket.close();
    } catch {
      // It was already closed.
    }
    if (phone.playerId) {
      this.room?.disconnect(phone.playerId);
      this.save();
      this.sync();
    }
    if (this.phones.size === 0) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  tick() {
    for (const [socket, phone] of this.phones) {
      if (Date.now() - phone.lastHeard > SILENT_PHONE_MS) this.drop(socket);
    }
    if (this.room?.tick()) this.save();
    this.sync();
  }

  save() {
    if (!this.room) return;
    this.ctx.storage.put('room', this.room.save());
    this.ctx.storage.setAlarm(Date.now() + KEEP_EMPTY_GAME_MS);
  }

  /** Runs a while after the last save. Deletes the game if everybody left. */
  async alarm() {
    if (this.phones.size > 0) {
      await this.ctx.storage.setAlarm(Date.now() + KEEP_EMPTY_GAME_MS);
      return;
    }
    this.room = null;
    await this.ctx.storage.deleteAll();
  }
}
