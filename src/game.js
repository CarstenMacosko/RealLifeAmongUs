// All the game rules live here. This file knows nothing about networking, so
// it is easy to test: call methods on a Room, then look at room.viewFor(id).
import { distanceM } from './geo.js';
import { DEFAULT_TASKS } from './tasks.js';

const randomUUID = () => crypto.randomUUID();

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 20;
const GPS_STALE_MS = 60_000; // how long we trust someone's last known location
const FALSE_REPORT_COOLDOWN_MS = 30_000;
const HOST_TIMEOUT_MS = 20_000;

// Numeric settings: [default, min, max]
export const SETTING_LIMITS = {
  imposters: [1, 1, 5],
  killCooldownSec: [45, 5, 300],
  killRangeM: [8, 2, 50],
  tasksPerPlayer: [4, 1, 10],
  votingSec: [120, 15, 600],
  emergencyMeetings: [1, 0, 5],
};
// 'gps' = the server checks phone locations.
// 'tag' = physically tag your victim, then tap their name (best indoors).
const PROXIMITY_MODES = ['gps', 'tag'];

/** An error that is safe to show to the player. */
export class GameError extends Error {}
const check = (condition, message) => {
  if (!condition) throw new GameError(message);
};
const cleanText = (value, max) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';

function shuffle(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export class Room {
  constructor(code, now = Date.now) {
    this.code = code;
    this.now = now;
    this.phase = 'lobby'; // lobby -> playing <-> meeting -> ended -> lobby
    this.players = new Map();
    this.hostId = null;
    this.settings = { proximityMode: 'gps', revealEjectedRole: true };
    for (const [key, [initial]] of Object.entries(SETTING_LIMITS)) this.settings[key] = initial;
    this.taskPool = DEFAULT_TASKS.map((name) => ({ id: randomUUID(), name }));
    this.meeting = null;
    this.result = null;
  }

  // ---------- Saving ----------

  /** A plain copy of the whole game. It holds every secret, so never send it to a phone. */
  save() {
    const { now, players, ...rest } = this;
    return structuredClone({ ...rest, players: [...players.values()] });
  }

  static load({ players, ...rest }, now = Date.now) {
    const room = Object.assign(new Room(rest.code, now), rest);
    // Nobody is connected right after a restart. Phones rejoin on their own.
    room.players = new Map(players.map((p) => [p.id, { ...p, connected: false, lastSeen: now() }]));
    return room;
  }

  // ---------- Joining and leaving ----------

  join(rawName) {
    const name = cleanText(rawName, 16);
    check(name, 'Enter a name');
    check(this.phase === 'lobby', 'That game has already started');
    check(this.players.size < MAX_PLAYERS, 'That game is full');
    const taken = [...this.players.values()].some((p) => p.name.toLowerCase() === name.toLowerCase());
    check(!taken, 'Someone already has that name');
    const player = {
      id: randomUUID(),
      token: randomUUID(), // secret: lets a phone reconnect as this player
      name,
      connected: true,
      lastSeen: this.now(),
      position: null,
      ...this.freshStats(),
    };
    this.players.set(player.id, player);
    this.hostId ??= player.id;
    return player;
  }

  freshStats() {
    return {
      role: null,
      alive: true,
      isBody: false, // dead and not found yet
      knownDead: false, // everybody knows they are dead
      tasks: [],
      killReadyAt: 0,
      reportReadyAt: 0,
      emergenciesLeft: 0,
    };
  }

  reconnect(token) {
    const player = [...this.players.values()].find((p) => p.token === token);
    check(player, 'Could not rejoin that game');
    player.connected = true;
    player.lastSeen = this.now();
    return player;
  }

  disconnect(id) {
    const player = this.players.get(id);
    if (!player) return;
    player.connected = false;
    player.lastSeen = this.now();
  }

  remove(id) {
    this.players.delete(id);
    if (this.hostId === id) this.hostId = this.pickNewHost();
    if (this.phase === 'playing') this.checkWin();
    if (this.meeting) {
      delete this.meeting.votes[id];
      for (const [voter, target] of Object.entries(this.meeting.votes)) {
        if (target === id) delete this.meeting.votes[voter]; // they may vote again
      }
      this.finishVotingIfDone();
    }
  }

  pickNewHost() {
    const all = [...this.players.values()];
    return (all.find((p) => p.connected) ?? all[0])?.id ?? null;
  }

  // ---------- Lobby (host only) ----------

  updateSettings(id, changes) {
    this.requireHost(id);
    this.requirePhase('lobby');
    for (const [key, value] of Object.entries(changes ?? {})) {
      if (Object.hasOwn(SETTING_LIMITS, key)) {
        const [, min, max] = SETTING_LIMITS[key];
        check(Number.isInteger(value) && value >= min && value <= max, 'That setting is out of range');
      } else if (key === 'proximityMode') {
        check(PROXIMITY_MODES.includes(value), 'Unknown proximity mode');
      } else if (key === 'revealEjectedRole') {
        check(typeof value === 'boolean', 'Invalid setting');
      } else {
        throw new GameError('Unknown setting');
      }
      this.settings[key] = value;
    }
  }

  addTask(id, rawName) {
    this.requireHost(id);
    this.requirePhase('lobby');
    const name = cleanText(rawName, 80);
    check(name, 'Describe the task first');
    check(this.taskPool.length < 60, 'That is plenty of tasks');
    this.taskPool.push({ id: randomUUID(), name });
  }

  removeTask(id, taskId) {
    this.requireHost(id);
    this.requirePhase('lobby');
    this.taskPool = this.taskPool.filter((t) => t.id !== taskId);
  }

  kick(id, targetId) {
    this.requireHost(id);
    check(targetId !== id, "You can't remove yourself");
    this.remove(targetId);
  }

  start(id) {
    this.requireHost(id);
    this.requirePhase('lobby');
    const players = [...this.players.values()];
    check(players.length >= MIN_PLAYERS, `You need at least ${MIN_PLAYERS} players`);
    check(this.settings.imposters < players.length / 2, 'Too many imposters for this many players');
    check(this.taskPool.length > 0, 'Add at least one task');

    const imposters = new Set(shuffle(players).slice(0, this.settings.imposters));
    for (const player of players) {
      Object.assign(player, this.freshStats(), {
        role: imposters.has(player) ? 'imposter' : 'crewmate',
        // Imposters get a list too. Theirs is fake, and does not move the bar.
        tasks: shuffle(this.taskPool)
          .slice(0, this.settings.tasksPerPlayer)
          .map((t) => ({ ...t, done: false })),
        emergenciesLeft: this.settings.emergencyMeetings,
      });
    }
    this.result = null;
    this.beginPlaying();
  }

  // ---------- Playing ----------

  beginPlaying() {
    this.phase = 'playing';
    this.meeting = null;
    for (const p of this.players.values()) {
      p.killReadyAt = this.now() + this.settings.killCooldownSec * 1000;
    }
  }

  updatePosition(id, { lat, lng, accuracy } = {}) {
    const player = this.requirePlayer(id);
    check(
      Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180,
      'Invalid location',
    );
    player.position = { lat, lng, accuracy: Number.isFinite(accuracy) ? accuracy : null, at: this.now() };
  }

  hasGps(player) {
    return player.position !== null && this.now() - player.position.at < GPS_STALE_MS;
  }

  inKillRange(killer, victim) {
    if (this.settings.proximityMode === 'tag') return true;
    return (
      this.hasGps(killer) &&
      this.hasGps(victim) &&
      distanceM(killer.position, victim.position) <= this.settings.killRangeM
    );
  }

  /** Living crewmates this imposter could kill right now (ignoring cooldown). */
  killTargets(killer) {
    if (this.phase !== 'playing' || killer.role !== 'imposter' || !killer.alive) return [];
    return [...this.players.values()].filter(
      (p) => p.alive && p.role === 'crewmate' && this.inKillRange(killer, p),
    );
  }

  kill(id, targetId) {
    this.requirePhase('playing');
    const killer = this.requirePlayer(id);
    check(killer.alive && killer.role === 'imposter', "You can't do that");
    check(this.now() >= killer.killReadyAt, 'Your kill is still cooling down');
    const victim = this.killTargets(killer).find((p) => p.id === targetId);
    check(victim, 'They got out of range');
    victim.alive = false;
    victim.isBody = true;
    killer.killReadyAt = this.now() + this.settings.killCooldownSec * 1000;
    this.checkWin();
  }

  completeTask(id, taskId) {
    this.requirePhase('playing');
    const player = this.requirePlayer(id);
    check(!player.isBody, 'You are a body! Stay still until someone finds you');
    const task = player.tasks.find((t) => t.id === taskId);
    check(task, 'That is not one of your tasks');
    task.done = true;
    this.checkWin();
  }

  // ---------- Meetings ----------

  report(id, bodyId) {
    this.requirePhase('playing');
    const caller = this.requireAlive(id);
    check(this.now() >= caller.reportReadyAt, 'Wait a bit before reporting again');
    const body = this.players.get(bodyId);
    if (!body?.isBody) {
      // The penalty stops people from guessing names to find out who is dead.
      caller.reportReadyAt = this.now() + FALSE_REPORT_COOLDOWN_MS;
      throw new GameError('That player is not a body. You can report again in 30 seconds');
    }
    this.beginMeeting(caller, body);
  }

  emergency(id) {
    this.requirePhase('playing');
    const caller = this.requireAlive(id);
    check(caller.emergenciesLeft > 0, 'You have no emergency meetings left');
    caller.emergenciesLeft--;
    this.beginMeeting(caller, null);
  }

  beginMeeting(caller, body) {
    const bodies = [...this.players.values()].filter((p) => p.isBody);
    for (const p of bodies) {
      p.isBody = false;
      p.knownDead = true;
    }
    this.phase = 'meeting';
    this.meeting = {
      stage: 'gather', // gather -> voting -> result
      callerName: caller.name,
      bodyName: body?.name ?? null,
      deadNames: bodies.map((p) => p.name),
      votes: {}, // voterId -> targetId or 'skip'
      endsAt: null,
      outcome: null,
    };
  }

  startVoting(id) {
    this.requireHost(id);
    check(this.meeting?.stage === 'gather', 'Voting has already started');
    this.meeting.stage = 'voting';
    this.meeting.endsAt = this.now() + this.settings.votingSec * 1000;
  }

  vote(id, targetId) {
    check(this.meeting?.stage === 'voting', 'Voting is not open');
    this.requireAlive(id);
    check(!Object.hasOwn(this.meeting.votes, id), 'You already voted');
    check(targetId === 'skip' || this.players.get(targetId)?.alive, 'You cannot vote for them');
    this.meeting.votes[id] = targetId;
    this.finishVotingIfDone();
  }

  finishVotingIfDone() {
    if (this.meeting?.stage !== 'voting') return;
    const waiting = [...this.players.values()].some(
      (p) => p.alive && p.connected && !Object.hasOwn(this.meeting.votes, p.id),
    );
    if (!waiting) this.finishVoting();
  }

  finishVoting() {
    const counts = new Map();
    for (const target of Object.values(this.meeting.votes)) {
      counts.set(target, (counts.get(target) ?? 0) + 1);
    }
    const ranked = [...counts].sort((a, b) => b[1] - a[1]);
    const tied = ranked.length > 1 && ranked[0][1] === ranked[1][1];
    const ejected = ranked.length && !tied ? this.players.get(ranked[0][0]) : undefined; // 'skip' -> undefined
    if (ejected) {
      ejected.alive = false;
      ejected.knownDead = true;
    }
    this.meeting.stage = 'result';
    this.meeting.endsAt = null;
    this.meeting.outcome = {
      ejectedName: ejected?.name ?? null,
      wasImposter: ejected && this.settings.revealEjectedRole ? ejected.role === 'imposter' : null,
      tied,
      tally: ranked.map(([target, votes]) => ({
        name: target === 'skip' ? 'Skip' : this.players.get(target).name,
        votes,
      })),
    };
  }

  resume(id) {
    this.requireHost(id);
    check(this.meeting?.stage === 'result', 'The meeting is not over');
    this.beginPlaying();
    this.checkWin();
  }

  // ---------- Winning ----------

  taskProgress() {
    const tasks = [...this.players.values()].filter((p) => p.role === 'crewmate').flatMap((p) => p.tasks);
    return { done: tasks.filter((t) => t.done).length, total: tasks.length };
  }

  checkWin() {
    const alive = [...this.players.values()].filter((p) => p.alive);
    const imposters = alive.filter((p) => p.role === 'imposter').length;
    const crew = alive.length - imposters;
    const { done, total } = this.taskProgress();
    if (imposters === 0) this.end('crewmates', 'Every imposter is gone');
    else if (imposters >= crew) this.end('imposters', 'The imposters took over');
    else if (total > 0 && done === total) this.end('crewmates', 'Every task is finished');
  }

  end(winner, reason) {
    this.phase = 'ended';
    this.meeting = null;
    this.result = { winner, reason };
  }

  playAgain(id) {
    this.requireHost(id);
    this.requirePhase('ended');
    this.phase = 'lobby';
    this.result = null;
    for (const p of [...this.players.values()]) {
      if (p.connected) Object.assign(p, this.freshStats());
      else this.players.delete(p.id);
    }
  }

  // ---------- Clock and views ----------

  /** Called about once a second by the server. Returns true if something changed. */
  tick() {
    let changed = false;
    if (this.meeting?.stage === 'voting' && this.now() >= this.meeting.endsAt) {
      this.finishVoting();
      changed = true;
    }
    const host = this.players.get(this.hostId);
    if (host && !host.connected && this.now() - host.lastSeen > HOST_TIMEOUT_MS) {
      const next = this.pickNewHost();
      changed ||= next !== this.hostId;
      this.hostId = next;
    }
    return changed;
  }

  /**
   * Everything one player's phone is allowed to know. Never send the Room
   * itself to a phone: anything secret has to be left out right here.
   */
  viewFor(id) {
    const me = this.requirePlayer(id);
    const ended = this.phase === 'ended';
    const isImposter = me.role === 'imposter';
    const all = [...this.players.values()];
    const { meeting } = this;
    return {
      code: this.code,
      phase: this.phase,
      hostId: this.hostId,
      settings: this.settings,
      settingLimits: SETTING_LIMITS,
      minPlayers: MIN_PLAYERS,
      taskPool: this.phase === 'lobby' ? this.taskPool : [],
      progress: this.taskProgress(),
      result: this.result,
      players: all.map((p) => ({
        id: p.id,
        name: p.name,
        connected: p.connected,
        gps: this.hasGps(p),
        knownDead: ended ? !p.alive : p.knownDead,
        role: ended ? p.role : null,
      })),
      me: {
        id: me.id,
        name: me.name,
        role: me.role,
        alive: me.alive,
        isBody: me.isBody,
        tasks: me.tasks,
        emergenciesLeft: me.emergenciesLeft,
        reportReadyAt: me.reportReadyAt,
      },
      imposter: isImposter
        ? {
            teammates: all.filter((p) => p !== me && p.role === 'imposter').map((p) => p.name),
            killReadyAt: me.killReadyAt,
            targets: this.killTargets(me).map((p) => ({ id: p.id, name: p.name })),
          }
        : null,
      meeting: meeting && {
        stage: meeting.stage,
        callerName: meeting.callerName,
        bodyName: meeting.bodyName,
        deadNames: meeting.deadNames,
        endsAt: meeting.endsAt,
        outcome: meeting.outcome,
        votedIds: Object.keys(meeting.votes), // who voted, but not for whom
        myVote: meeting.votes[id] ?? null,
      },
    };
  }

  // ---------- Guards ----------

  requirePlayer(id) {
    const player = this.players.get(id);
    check(player, 'You are not in this game');
    return player;
  }
  requireAlive(id) {
    const player = this.requirePlayer(id);
    check(player.alive, "You can't do that while dead");
    return player;
  }
  requireHost(id) {
    this.requirePlayer(id);
    check(id === this.hostId, 'Only the host can do that');
  }
  requirePhase(phase) {
    check(this.phase === phase, "You can't do that right now");
  }
}
