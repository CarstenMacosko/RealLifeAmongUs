// All the game rules live here. Everyone is a snowman. The imposters
// are secretly abominable snowmen, and a killed player nobody has found yet is
// a body.
//
// This file knows nothing about networking, so it is easy to test: call
// methods on a Room, then look at room.viewFor(id).
import { measureDistances, planChirps } from './ranging.js';
import { DEFAULT_TASKS } from './tasks.js';

const randomUUID = () => crypto.randomUUID();

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 20;
const COUNTDOWN_MS = 5_000; // shown on every phone when the host starts the game
const KILL_WINDOW_MS = 5_000; // after a scan, how long the imposter has to pick someone
const KILL_WINDOW_GRACE_MS = 500; // forgives a slow connection
const SCAN_LEAD_MS = 500; // time for the orders to reach every phone
const SCAN_REPLY_MS = 3_000; // how long to wait for phones to report what they heard
const SHOW_VOTES_MS = 6_000; // how long everyone sees who voted for whom, plus a bit for every vote
const SHOW_EACH_VOTE_MS = 350; // the same as in style.css, under "Voting"
const CONFIRM_KILL_MS = 20_000; // how long a victim has to answer
const FALSE_REPORT_COOLDOWN_MS = 30_000;
const HOST_TIMEOUT_MS = 20_000;

// Numeric settings: [default, min, max]
export const SETTING_LIMITS = {
  imposters: [1, 1, 5],
  killCooldownSec: [45, 5, 300],
  killRangeM: [3, 1, 10],
  tasksPerPlayer: [6, 1, 10],
  votingSec: [120, 15, 600],
};

// 'silent' is above most people's hearing. 'quiet' is easier for phones to hear, but some people hear it too.
const CHIRP_SOUNDS = ['silent', 'quiet'];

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
    this.settings = { revealEjectedRole: true, chirpSound: 'silent' };
    for (const [key, [initial]] of Object.entries(SETTING_LIMITS)) this.settings[key] = initial;
    this.taskPool = DEFAULT_TASKS.map((task) => ({ id: randomUUID(), ...task }));
    this.meeting = null;
    this.result = null;
    this.startsAt = 0; // when the countdown ends
    this.scan = null; // the chirp scan going on right now, if any
  }

  // ---------- Saving ----------

  /** A plain copy of the whole game. It holds every secret, so never send it to a phone. */
  save() {
    const { now, players, ...rest } = this;
    return structuredClone({ ...rest, players: [...players.values()] });
  }

  static load({ players, ...rest }, now = Date.now) {
    const room = Object.assign(new Room(rest.code, now), rest);
    room.settings = { ...new Room(rest.code).settings, ...rest.settings };
    // Nobody is connected right after a restart. Phones rejoin on their own.
    room.players = new Map(players.map((p) => [p.id, { ...p, connected: false, mic: false, lastSeen: now() }]));
    for (const p of room.players.values()) p.hat ??= room.freeHat(); // saved before there were hats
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
      hat: this.freeHat(),
      id: randomUUID(),
      token: randomUUID(), // secret: lets a phone reconnect as this player
      name,
      connected: true,
      mic: false, // is their microphone on, so scans can find them?
      lastSeen: this.now(),
      ...this.freshStats(),
    };
    this.players.set(player.id, player);
    this.hostId ??= player.id;
    return player;
  }

  /** The first hat color nobody is wearing. See public/hats.js. */
  freeHat() {
    const worn = new Set([...this.players.values()].map((p) => p.hat));
    let hat = 0;
    while (worn.has(hat)) hat++;
    return hat;
  }

  freshStats() {
    return {
      role: null,
      alive: true,
      isBody: false, // dead and not found yet
      knownDead: false, // everybody knows they are dead
      tasks: [],
      killReadyAt: 0,
      taggedUntil: null, // an imposter says they killed us, and we have until then to answer
      scanResult: null, // imposters only: { targets: [{ id, name, meters }], until, problem }
      lastKill: null, // imposters only: { victimId, name, status: 'waiting' | 'confirmed' | 'denied' }
      reportReadyAt: 0,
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
    player.mic = false;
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
      } else if (key === 'chirpSound') {
        check(CHIRP_SOUNDS.includes(value), 'Unknown chirp sound');
      } else if (key === 'revealEjectedRole') {
        check(typeof value === 'boolean', 'Invalid setting');
      } else {
        throw new GameError('Unknown setting');
      }
      this.settings[key] = value;
    }
  }

  addTask(id, rawName, rawLocation) {
    this.requireHost(id);
    this.requirePhase('lobby');
    const name = cleanText(rawName, 80);
    check(name, 'Describe the task first');
    check(this.taskPool.length < 60, 'That is plenty of tasks');
    this.taskPool.push({ id: randomUUID(), name, location: cleanText(rawLocation, 30) });
  }

  /** Locations we keep out of the public code: { 'task name': 'location' }. */
  usePrivateLocations(byTaskName) {
    for (const task of this.taskPool) {
      if (Object.hasOwn(byTaskName, task.name)) task.location = cleanText(byTaskName[task.name], 30);
    }
  }
  setTaskLocation(id, taskId, rawLocation) {
    this.requireHost(id);
    this.requirePhase('lobby');
    const task = this.taskPool.find((t) => t.id === taskId);
    check(task, 'That task was removed');
    task.location = cleanText(rawLocation, 30);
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
      });
    }
    this.result = null;
    this.beginPlaying();
    this.startsAt = this.now() + COUNTDOWN_MS;
    for (const p of players) p.killReadyAt += COUNTDOWN_MS;
  }

  // ---------- Playing ----------

  beginPlaying() {
    this.phase = 'playing';
    this.meeting = null;
    this.scan = null;
    for (const p of this.players.values()) {
      p.killReadyAt = this.now() + this.settings.killCooldownSec * 1000;
      p.lastKill = null;
      p.scanResult = null;
    }
  }

  setMic(id, on) {
    this.requirePlayer(id).mic = on === true;
  }

  /**
   * Step 1 of a kill: everyone's phone chirps, to find out who is close enough.
   * The server sends out this.scan, and phones answer with scanReport().
   */
  startScan(id) {
    this.requirePhase('playing');
    const killer = this.requireReadyToKill(id);
    check(killer.mic, 'Turn on your microphone first');
    check(!this.scan, 'Your phone is busy. Try again in a few seconds');
    const targets = this.killTargets(killer).filter((p) => p.connected && p.mic).map((p) => p.id);
    const plan = planChirps(targets);
    killer.scanResult = null;
    this.scan = {
      id: randomUUID(), killerId: id, sound: this.settings.chirpSound, plan, reports: {},
      startsAt: this.now() + SCAN_LEAD_MS,
      endsAt: this.now() + SCAN_LEAD_MS + plan.seconds * 1000 + SCAN_REPLY_MS,
    };
  }

  /** What one phone heard. See analyze() in public/dsp.js. */
  scanReport(id, { scanId, own, heard } = {}) {
    if (this.scan?.id !== scanId) return; // too late
    if (id !== this.scan.killerId && !Object.hasOwn(this.scan.plan.targets, id)) return;
    const times = (list) => (Array.isArray(list) ? list.slice(0, 60).map((t) => (Number.isFinite(t) ? t : null)) : []);
    this.scan.reports[id] = { own: times(own), heard: times(heard).filter((t) => t !== null) };
    if (Object.keys(this.scan.reports).length === Object.keys(this.scan.plan.targets).length + 1) this.finishScan();
  }

  finishScan() {
    const { killerId, plan, reports } = this.scan;
    this.scan = null;
    const killer = this.players.get(killerId);
    if (this.phase !== 'playing' || !killer?.alive) return;
    const { [killerId]: heard, ...others } = reports;
    const distances = heard ? measureDistances(plan, heard, others) : new Map();
    const targets = this.killTargets(killer)
      .filter((p) => distances.get(p.id) <= this.settings.killRangeM)
      .map((p) => ({ id: p.id, name: p.name, meters: Math.round(distances.get(p.id) * 10) / 10 }))
      .sort((a, b) => a.meters - b.meters);
    killer.scanResult = {
      targets,
      until: targets.length ? this.now() + KILL_WINDOW_MS : null,
      // 'paused': their phone sent nothing back. 'silent': it couldn't even hear itself.
      problem: !heard?.own.length ? 'paused' : heard.own.every((time) => time === null) ? 'silent' : null,
    };
  }

  /** Step 2: pick someone the scan found. They are dead at once, and only find out now. */
  kill(id, targetId) {
    this.requirePhase('playing');
    const killer = this.requireReadyToKill(id);
    const { targets = [], until = 0 } = killer.scanResult ?? {};
    check(until && this.now() <= until + KILL_WINDOW_GRACE_MS, 'Too slow! Scan again');
    const victim = this.players.get(targetId);
    check(targets.some((t) => t.id === targetId) && victim?.alive, 'They got away. Scan again');
    this.startKillCooldown(killer);
    this.settleKill(victim, true);
    killer.lastKill = { victimId: victim.id, name: victim.name, status: 'confirmed' };
    this.checkWin();
  }

  startKillCooldown(killer) {
    killer.killReadyAt = this.now() + this.settings.killCooldownSec * 1000;
    killer.scanResult = null;
  }

  /** Living crewmates this imposter could claim to have tagged (ignoring cooldown). */
  killTargets(killer) {
    if (this.phase !== 'playing' || killer.role !== 'imposter' || !killer.alive) return [];
    return [...this.players.values()].filter((p) => p.alive && p.role === 'crewmate' && !p.taggedUntil);
  }

  /**
   * The backup for when scanning fails: pick anyone by name.
   * The imposter says they tagged them, and the victim's phone asks if it is true.
   * The cooldown starts now either way, so tapping random names doesn't pay off.
   */
  tag(id, targetId) {
    this.requirePhase('playing');
    const killer = this.requireReadyToKill(id);
    const victim = this.killTargets(killer).find((p) => p.id === targetId);
    check(victim, "You can't kill them right now");
    victim.taggedUntil = this.now() + CONFIRM_KILL_MS;
    this.startKillCooldown(killer);
    killer.lastKill = { victimId: victim.id, name: victim.name, status: 'waiting' };
  }

  answerKill(id, wasTagged) {
    this.requirePhase('playing');
    const victim = this.requirePlayer(id);
    check(victim.taggedUntil, 'Nobody tagged you');
    check(typeof wasTagged === 'boolean', 'Answer yes or no');
    this.settleKill(victim, wasTagged);
    this.checkWin();
  }

  settleKill(victim, died) {
    victim.taggedUntil = null;
    if (died) {
      victim.alive = false;
      victim.isBody = true;
    }
    for (const { lastKill } of this.players.values()) {
      if (lastKill?.victimId === victim.id && lastKill.status === 'waiting') {
        lastKill.status = died ? 'confirmed' : 'denied';
      }
    }
  }

  completeTask(id, taskId) {
    this.requirePhase('playing');
    const player = this.requirePlayer(id);
    check(!player.isBody, 'You were killed! Stay still until someone finds you');
    this.requireNotTagged(player);
    const task = player.tasks.find((t) => t.id === taskId);
    check(task, 'That is not one of your tasks');
    task.done = true;
    this.checkWin();
  }

  // ---------- Meetings ----------

  report(id, bodyId) {
    this.requirePhase('playing');
    const caller = this.requireAlive(id);
    this.requireNotTagged(caller);
    check(this.now() >= caller.reportReadyAt, 'Wait a bit before reporting again');
    const body = this.players.get(bodyId);
    // Someone lying down may not have answered their phone yet. They still count.
    if (!body?.isBody && !body?.taggedUntil) {
      // The penalty stops people from guessing names to find out who is dead.
      caller.reportReadyAt = this.now() + FALSE_REPORT_COOLDOWN_MS;
      throw new GameError('That player was not killed. You can report again in 30 seconds');
    }
    this.beginMeeting(caller, body);
  }

  beginMeeting(caller, body) {
    // Anyone who was tagged but hasn't answered yet is dead.
    for (const p of this.players.values()) if (p.taggedUntil) this.settleKill(p, true);
    this.checkWin();
    if (this.phase === 'ended') return;

    const bodies = [...this.players.values()].filter((p) => p.isBody);
    for (const p of bodies) {
      p.isBody = false;
      p.knownDead = true;
    }
    this.phase = 'meeting';
    this.scan = null;
    this.meeting = {
      stage: 'gather', // gather -> voting -> votes (who voted for whom) -> result
      callerId: caller.id,
      callerName: caller.name,
      bodyName: body.name,
      deadNames: bodies.map((p) => p.name),
      votes: {}, // voterId -> targetId or 'skip'
      endsAt: null,
      outcome: null,
    };
  }

  /**
   * For someone who was killed in real life, but whose kill never got tapped in:
   * without this, the game thinks they are alive and lets them vote.
   */
  imDead(id) {
    const player = this.requireAlive(id);
    check(['gather', 'voting'].includes(this.meeting?.stage), 'You can only do that in a meeting');
    check(player.role === 'crewmate', 'Imposters cannot be killed');
    player.alive = false;
    player.knownDead = true;
    this.meeting.deadNames.push(player.name);
    delete this.meeting.votes[id];
    this.checkWin();
    this.finishVotingIfDone();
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
    this.meeting.stage = 'votes';
    this.meeting.endsAt = this.now() + SHOW_VOTES_MS + Object.keys(this.meeting.votes).length * SHOW_EACH_VOTE_MS;
    this.meeting.outcome = {
      ejectedId: ejected?.id ?? null,
      ejectedName: ejected?.name ?? null,
      wasImposter: ejected && this.settings.revealEjectedRole ? ejected.role === 'imposter' : null,
      ejectedHat: ejected?.hat ?? null,
      tied,
    };
  }

  /** Everyone has seen the votes, so now somebody gets thrown out of the hot tub. */
  showResult() {
    this.meeting.stage = 'result';
    this.meeting.endsAt = null;
    const ejected = this.players.get(this.meeting.outcome.ejectedId);
    if (ejected) {
      ejected.alive = false;
      ejected.knownDead = true;
    }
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
    if (imposters === 0) this.end('crewmates', 'Every imposter was caught');
    else if (imposters >= crew) this.end('imposters', 'The imposters froze everybody out');
    else if (total > 0 && done === total) this.end('crewmates', 'Every task got done');
  }

  end(winner, reason) {
    this.phase = 'ended';
    this.scan = null;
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
    } else if (this.meeting?.stage === 'votes' && this.now() >= this.meeting.endsAt) {
      this.showResult();
      changed = true;
    }
    if (this.scan && this.now() >= this.scan.endsAt) {
      this.finishScan(); // a phone didn't answer, so go with what we have
      changed = true;
    }
    for (const p of this.players.values()) {
      if (p.scanResult?.until && this.now() > p.scanResult.until + KILL_WINDOW_GRACE_MS) {
        p.scanResult = null;
        changed = true;
      }
    }
    if (this.phase === 'playing') {
      const expired = [...this.players.values()].filter((p) => p.taggedUntil && this.now() >= p.taggedUntil);
      for (const p of expired) this.settleKill(p, true); // no answer means dead
      if (expired.length) {
        this.checkWin();
        changed = true;
      }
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
      startsAt: this.startsAt,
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
        hat: p.hat,
        connected: p.connected,
        mic: p.mic,
        knownDead: ended ? !p.alive : p.knownDead,
        role: ended ? p.role : null,
      })),
      me: {
        id: me.id,
        name: me.name,
        role: me.role,
        alive: me.alive,
        isBody: me.isBody,
        taggedUntil: me.taggedUntil, // never say who tagged them: it may be a wrong tap
        tasks: me.tasks,
        reportReadyAt: me.reportReadyAt,
      },
      imposter: isImposter
        ? {
            teammates: all.filter((p) => p !== me && p.role === 'imposter').map((p) => p.name),
            killReadyAt: me.killReadyAt,
            lastKill: me.lastKill && { name: me.lastKill.name, status: me.lastKill.status },
            scanning: this.scan?.killerId === id,
            scanResult: me.scanResult,
            targets: this.killTargets(me).map((p) => ({ id: p.id, name: p.name })),
          }
        : null,
      meeting: meeting && {
        stage: meeting.stage,
        callerId: meeting.callerId,
        callerName: meeting.callerName,
        bodyName: meeting.bodyName,
        deadNames: meeting.deadNames,
        endsAt: meeting.endsAt,
        outcome: meeting.stage === 'result' ? meeting.outcome : null, // no spoilers
        votes: meeting.stage === 'votes' ? meeting.votes : null, // voterId -> targetId or 'skip'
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
  requireReadyToKill(id) {
    const killer = this.requirePlayer(id);
    check(killer.alive && killer.role === 'imposter', "You can't do that");
    check(this.now() >= killer.killReadyAt, 'Your kill is still cooling down');
    return killer;
  }
  requireNotTagged(player) {
    check(!player.taggedUntil, 'First answer whether you were tagged');
  }
  requireHost(id) {
    this.requirePlayer(id);
    check(id === this.hostId, 'Only the host can do that');
  }
  requirePhase(phase) {
    check(this.phase === phase, "You can't do that right now");
  }
}
