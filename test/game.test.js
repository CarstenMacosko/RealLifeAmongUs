import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HATS } from '../public/hats.js';
import { MAX_PLAYERS, Room } from '../src/game.js';

function setup({ players = 6, start = true, ...settings } = {}) {
  let time = 1_000_000;
  const room = new Room('TEST', () => time);
  const joined = Array.from({ length: players }, (_, i) => room.join(`P${i}`));
  const host = joined[0];
  room.updateSettings(host.id, settings);
  if (start) room.start(host.id);
  return {
    room, host, players: joined,
    /** Tag someone, and have them admit it. */
    kill: (killer, victim) => {
      room.tag(killer.id, victim.id);
      room.answerKill(victim.id, true);
    },
    wait: (sec) => { time += sec * 1000; },
    /** Start a meeting: the last crewmate is killed, and the first one finds them. */
    findBody: () => {
      const crew = joined.filter((p) => p.role === 'crewmate');
      time += 300_000;
      room.tag(joined.find((p) => p.role === 'imposter').id, crew.at(-1).id);
      room.answerKill(crew.at(-1).id, true);
      room.report(crew[0].id, crew.at(-1).id);
    },
    imposters: joined.filter((p) => p.role === 'imposter'),
    crew: joined.filter((p) => p.role === 'crewmate'),
  };
}

test('start picks the right number of imposters and hands out tasks', () => {
  const { imposters, players } = setup({ players: 8, imposters: 2, tasksPerPlayer: 3 });
  assert.equal(imposters.length, 2);
  assert.ok(players.every((p) => p.tasks.length === 3));
});

test('needs enough players, and only the host can start', () => {
  const small = setup({ players: 3, start: false });
  assert.throws(() => small.room.start(small.host.id), /at least 4/);
  const { room, players } = setup({ start: false });
  assert.throws(() => room.start(players[1].id), /Only the host/);
});

test('kills respect the cooldown', () => {
  const { kill, imposters: [imp], crew, wait } = setup({ killCooldownSec: 30 });
  assert.throws(() => kill(imp, crew[0]), /cooling down/);
  wait(35); // the countdown, then the cooldown
  kill(imp, crew[0]);
  assert.equal(crew[0].alive, false);
  assert.throws(() => kill(imp, crew[1]), /cooling down/);
});

test('crewmates cannot kill, and imposters cannot kill each other', () => {
  const { room, imposters, crew, wait } = setup({ players: 8, imposters: 2 });
  wait(60);
  assert.throws(() => room.tag(crew[0].id, crew[1].id));
  assert.throws(() => room.tag(imposters[0].id, imposters[1].id), /can't kill them/);
});

test('saying no cancels the kill but keeps the cooldown', () => {
  const { room, imposters: [imp], crew, wait } = setup();
  wait(60);
  room.tag(imp.id, crew[0].id);
  assert.equal(crew[0].alive, true);
  assert.equal(room.viewFor(imp.id).imposter.lastKill.status, 'waiting');
  room.answerKill(crew[0].id, false);
  assert.equal(crew[0].alive, true);
  assert.equal(room.viewFor(imp.id).imposter.lastKill.status, 'denied');
  assert.throws(() => room.tag(imp.id, crew[1].id), /cooling down/);
  assert.throws(() => room.answerKill(crew[1].id, true), /Nobody tagged you/);
  room.completeTask(crew[0].id, crew[0].tasks[0].id);
});

test('not answering in time counts as dead', () => {
  const { room, imposters: [imp], crew, wait } = setup();
  wait(60);
  room.tag(imp.id, crew[0].id);
  wait(19);
  assert.equal(room.tick(), false);
  assert.equal(crew[0].alive, true);
  wait(1);
  assert.equal(room.tick(), true);
  assert.equal(crew[0].isBody, true);
});

test('a tagged player must answer before doing anything, and is not told who did it', () => {
  const { room, imposters: [imp], crew, wait } = setup();
  wait(60);
  const others = () => JSON.stringify(room.viewFor(crew[1].id));
  const before = others();
  room.tag(imp.id, crew[0].id);
  assert.equal(others(), before, 'nobody else can tell');
  for (const action of [
    () => room.report(crew[0].id, crew[1].id),
    () => room.completeTask(crew[0].id, crew[0].tasks[0].id),
  ]) assert.throws(action, /First answer/);
  const view = room.viewFor(crew[0].id);
  assert.ok(view.me.taggedUntil);
  assert.ok(!JSON.stringify({ ...view, players: [], hostId: null }).includes(imp.id));
});

test('a tagged player who has not answered can be reported, and dies when any meeting starts', () => {
  for (const reported of [0, 1]) {
    const { room, imposters, crew, wait } = setup({ players: 10, imposters: 2 });
    wait(60);
    room.tag(imposters[0].id, crew[0].id);
    room.answerKill(crew[0].id, true);
    room.tag(imposters[1].id, crew[1].id); // no answer yet
    room.report(crew[2].id, crew[reported].id);
    assert.equal(room.phase, 'meeting');
    assert.equal(crew[1].alive, false);
    assert.deepEqual(room.meeting.deadNames.sort(), [crew[0].name, crew[1].name].sort());
    assert.equal(crew[1].taggedUntil, null);
  }
});

test('a kill stays secret until the body is reported', () => {
  const { room, kill, imposters: [imp], crew, wait } = setup();
  wait(60);
  const before = JSON.stringify(room.viewFor(crew[1].id));
  kill(imp, crew[0]);
  assert.equal(JSON.stringify(room.viewFor(crew[1].id)), before);
  assert.equal(room.viewFor(crew[1].id).imposter, null);
  assert.ok(!before.includes('"imposter"}'), 'no roles leak');
  assert.throws(() => room.completeTask(crew[0].id, crew[0].tasks[0].id), /killed/);
  room.report(crew[1].id, crew[0].id);
  assert.equal(room.phase, 'meeting');
  assert.equal(room.viewFor(crew[1].id).meeting.bodyName, crew[0].name);
});

test('a false report has a cooldown', () => {
  const { room, kill, imposters: [imp], crew, wait } = setup();
  wait(60);
  kill(imp, crew[0]);
  assert.throws(() => room.report(crew[1].id, crew[2].id), /not killed/);
  assert.throws(() => room.report(crew[1].id, crew[0].id), /Wait/);
  wait(30);
  room.report(crew[1].id, crew[0].id);
});

test('voting out the last imposter wins the game for the crew', () => {
  const { room, host, players, findBody, wait, imposters: [imp] } = setup();
  findBody();
  room.startVoting(host.id);
  for (const p of players) if (p.alive) room.vote(p.id, imp.id);

  // First everyone sees who voted for whom, without giving away the ending.
  let seen = room.viewFor(host.id);
  assert.equal(seen.meeting.stage, 'votes');
  assert.equal(seen.meeting.votes[host.id] ?? imp.id, imp.id);
  assert.equal(seen.meeting.outcome, null);
  assert.equal(seen.players.find((p) => p.id === imp.id).knownDead, false);
  assert.throws(() => room.resume(host.id), /not over/);

  wait(20);
  room.tick();
  seen = room.viewFor(host.id);
  assert.equal(seen.meeting.stage, 'result');
  assert.equal(seen.meeting.votes, null);
  assert.equal(seen.meeting.outcome.wasImposter, true);
  assert.equal(imp.alive, false);
  room.resume(host.id);
  assert.equal(room.result.winner, 'crewmates');
});

test('ties and timeouts eject nobody, and play goes on', () => {
  const { room, host, findBody, crew, wait } = setup();
  findBody();
  room.startVoting(host.id);
  room.vote(crew[0].id, crew[1].id);
  room.vote(crew[1].id, crew[0].id);
  assert.throws(() => room.vote(crew[1].id, 'skip'), /already voted/);
  wait(120);
  room.tick();
  assert.equal(room.meeting.outcome.tied, true);
  wait(20);
  room.tick();
  room.resume(host.id);
  assert.equal(room.phase, 'playing');
});

test('crew wins by finishing tasks, and fake tasks do not count', () => {
  const { room, imposters: [imp], crew } = setup({ tasksPerPlayer: 1 });
  room.completeTask(imp.id, imp.tasks[0].id);
  assert.equal(room.taskProgress().done, 0);
  for (const p of crew) room.completeTask(p.id, p.tasks[0].id);
  assert.equal(room.result.winner, 'crewmates');
});

test('imposters win when they match the crew', () => {
  const { room, kill, imposters: [imp], crew, wait } = setup({ players: 4 });
  for (const victim of crew.slice(0, 2)) {
    wait(60);
    kill(imp, victim);
  }
  assert.equal(room.result.winner, 'imposters');
});

test('players can reconnect, and a missing host is replaced', () => {
  const { room, host, wait } = setup();
  room.disconnect(host.id);
  wait(21);
  room.tick();
  assert.notEqual(room.hostId, host.id);
  assert.equal(room.reconnect(host.token), host);
  assert.throws(() => room.reconnect('nope'));
});

test('play again returns everyone to a clean lobby', () => {
  const { room, host, crew } = setup({ tasksPerPlayer: 1 });
  for (const p of crew) room.completeTask(p.id, p.tasks[0].id);
  room.playAgain(host.id);
  assert.equal(room.phase, 'lobby');
  assert.ok([...room.players.values()].every((p) => p.role === null && p.alive));
  room.start(host.id);
});

test('a saved game loads back exactly, with everyone offline', () => {
  const { room, kill, imposters: [imp], crew, wait } = setup();
  wait(60);
  kill(imp, crew[0]);
  const loaded = Room.load(JSON.parse(JSON.stringify(room.save())), room.now);
  assert.ok([...loaded.players.values()].every((p) => !p.connected));
  for (const p of room.players.values()) loaded.reconnect(p.token);
  for (const id of room.players.keys()) assert.deepEqual(loaded.viewFor(id), room.viewFor(id));
});

test('the fishing task tells the phone to open its minigame', () => {
  const { room, host, players } = setup({ start: false });
  for (const t of [...room.taskPool]) if (t.name !== 'Go fishing') room.removeTask(host.id, t.id);
  room.start(host.id);
  for (const p of players) assert.equal(room.viewFor(p.id).me.tasks[0].game, 'fishing');
});

test('tasks have locations, on real and fake lists alike', () => {
  const { room, host, players } = setup({ start: false, tasksPerPlayer: 10 });
  room.addTask(host.id, 'Shovel', '  Front   porch ');
  const task = room.taskPool.at(-1);
  assert.equal(task.location, 'Front porch');
  assert.throws(() => room.setTaskLocation(players[1].id, task.id, 'Attic'), /Only the host/);
  assert.throws(() => room.setTaskLocation(host.id, 'nope', 'Attic'), /removed/);
  for (const t of [...room.taskPool].slice(0, -1)) room.removeTask(host.id, t.id);
  room.setTaskLocation(host.id, task.id, 'Attic');
  room.start(host.id);
  for (const p of players) assert.equal(room.viewFor(p.id).me.tasks[0].location, 'Attic');
});

/** Phone reports for a scan where each target is this many meters away. */
function reportScan(room, metersById) {
  const { id: scanId, killerId, plan } = room.scan;
  const late = 0.05;
  const targets = Object.keys(plan.targets);
  const heardByKiller = [];
  for (const id of targets) {
    const travel = metersById[id] === undefined ? null : (metersById[id] - 0.1) / 343;
    const own = plan.targets[id].map((t) => t + late);
    if (travel !== null) heardByKiller.push(...own.map((t) => t + travel));
    room.scanReport(id, { scanId, own, heard: travel === null ? [] : plan.hunter.map((t) => t + late + travel) });
  }
  room.scanReport(killerId, { scanId, own: plan.hunter.map((t) => t + late), heard: heardByKiller });
}
function setupScan(settings) {
  const game = setup(settings);
  for (const p of game.players) game.room.setMic(p.id, true);
  game.wait(300);
  return game;
}

test('a scan finds players in range, and killing one is instant', () => {
  const { room, imposters: [imp], crew: [near, far, silent] } = setupScan({ killRangeM: 3 });
  const before = JSON.stringify(room.viewFor(near.id));
  room.startScan(imp.id);
  assert.equal(room.viewFor(imp.id).imposter.scanning, true);
  reportScan(room, { [near.id]: 1.5, [far.id]: 5 });
  const { targets } = room.viewFor(imp.id).imposter.scanResult;
  assert.deepEqual(targets, [{ id: near.id, name: near.name, meters: 1.5 }]);
  assert.equal(JSON.stringify(room.viewFor(near.id)), before, 'the victim has no warning');
  assert.throws(() => room.kill(imp.id, far.id), /got away/);
  assert.throws(() => room.kill(imp.id, silent.id), /got away/);
  room.kill(imp.id, near.id);
  assert.equal(near.isBody, true);
  assert.equal(room.viewFor(near.id).me.taggedUntil, null, 'they are not asked to confirm');
  assert.throws(() => room.startScan(imp.id), /cooling down/);
});

test('after 5 seconds the imposter has to scan again', () => {
  const { room, imposters: [imp], crew: [victim], wait } = setupScan();
  room.startScan(imp.id);
  reportScan(room, { [victim.id]: 1 });
  wait(6);
  assert.throws(() => room.kill(imp.id, victim.id), /Too slow/);
  room.tick();
  assert.equal(room.viewFor(imp.id).imposter.scanResult, null);
  room.startScan(imp.id); // no cooldown for missing
  reportScan(room, { [victim.id]: 1 });
  room.kill(imp.id, victim.id);
  assert.equal(victim.alive, false);
});

test('a scan with nobody close says so, and can be repeated', () => {
  const { room, imposters: [imp], crew: [victim] } = setupScan();
  room.startScan(imp.id);
  reportScan(room, { [victim.id]: 6 });
  assert.deepEqual(room.viewFor(imp.id).imposter.scanResult, { targets: [], until: null, problem: null });
  room.startScan(imp.id);
  for (const id of [...Object.keys(room.scan.plan.targets), imp.id]) room.scanReport(id, { scanId: room.scan.id });
  assert.equal(room.viewFor(imp.id).imposter.scanResult.problem, 'paused', 'their own phone sent nothing');
  room.startScan(imp.id);
  for (const id of [...Object.keys(room.scan.plan.targets), imp.id]) room.scanReport(id, { scanId: room.scan.id, own: [null, null, null], heard: [] });
  assert.equal(room.viewFor(imp.id).imposter.scanResult.problem, 'silent', 'their own phone heard nothing');
});

test('a scan does not wait forever for a phone that never answers', () => {
  const { room, imposters: [imp], wait } = setupScan();
  room.startScan(imp.id);
  wait(10);
  assert.equal(room.tick(), true);
  assert.equal(room.scan, null);
  assert.deepEqual(room.viewFor(imp.id).imposter.scanResult.targets, []);
});

test('scan rules: imposters only, microphone on, one at a time, and meetings cancel it', () => {
  const { room, imposters: [one, two], crew, wait } = setup({ players: 8, imposters: 2 });
  wait(300);
  assert.throws(() => room.startScan(one.id), /microphone/);
  for (const p of [one, two, ...crew]) room.setMic(p.id, true);
  room.setMic(crew[0].id, false);
  assert.throws(() => room.startScan(crew[1].id), /can't do that/);
  assert.throws(() => room.kill(one.id, crew[1].id), /Scan again/);
  room.startScan(one.id);
  assert.ok(!Object.hasOwn(room.scan.plan.targets, crew[0].id), 'no microphone, no chirps');
  assert.ok(!Object.hasOwn(room.scan.plan.targets, two.id));
  assert.equal(room.viewFor(two.id).imposter.scanning, false);
  assert.throws(() => room.startScan(two.id), /busy/);
  room.scanReport(crew[1].id, { scanId: 'old', own: 'junk' });
  room.tag(two.id, crew[2].id); // the backup works during a scan
  room.answerKill(crew[2].id, true);
  room.report(crew[1].id, crew[2].id);
  assert.equal(room.scan, null);
});

test('the game starts with a countdown, and the kill cooldown begins after it', () => {
  const { room, host, imposters: [imp], wait } = setup({ killCooldownSec: 30 });
  assert.equal(room.viewFor(host.id).startsAt - room.now(), 5000);
  assert.equal(room.viewFor(imp.id).imposter.killReadyAt - room.now(), 35_000);
  wait(34);
  room.setMic(imp.id, true);
  assert.throws(() => room.startScan(imp.id), /cooling down/);
  wait(1);
  room.startScan(imp.id);
});

test('private locations replace the public ones, matched by task name', () => {
  const { room } = setup({ start: false });
  const [first, second] = room.taskPool;
  const before = second.location;
  room.usePrivateLocations({ [first.name]: 'Secret spot', 'No such task': 'Nowhere' });
  assert.equal(first.location, 'Secret spot');
  assert.equal(second.location, before);
});

test('votes stay secret until everyone has voted', () => {
  const { room, host, findBody, crew } = setup();
  findBody();
  room.startVoting(host.id);
  room.vote(crew[0].id, crew[1].id);
  const { meeting } = room.viewFor(crew[1].id);
  assert.deepEqual(meeting.votedIds, [crew[0].id]);
  assert.equal(meeting.votes, null);
});

test('everyone gets their own hat color, and a free one is used again', () => {
  const { room, players } = setup({ players: MAX_PLAYERS, start: false });
  assert.equal(new Set(players.map((p) => p.hat)).size, MAX_PLAYERS);
  assert.equal(new Set(HATS.map((h) => h.color)).size, HATS.length);
  assert.ok(players.every((p) => HATS[p.hat]));
  room.remove(players[3].id);
  assert.equal(room.join('New').hat, 3);
});

test('someone whose kill was never tapped in can say so in the meeting', () => {
  const { room, host, findBody, crew, imposters: [imp] } = setup({ players: 7 });
  findBody();
  room.startVoting(host.id);
  room.vote(crew[1].id, imp.id);
  room.imDead(crew[1].id);
  const view = room.viewFor(crew[1].id);
  assert.equal(view.me.alive, false);
  assert.deepEqual(view.meeting.votedIds, [], 'their vote is taken back');
  assert.ok(view.meeting.deadNames.includes(crew[1].name));
  assert.throws(() => room.vote(crew[1].id, 'skip'), /dead/);
  assert.throws(() => room.imDead(imp.id), /cannot be killed/);
});
