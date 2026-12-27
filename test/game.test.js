import assert from 'node:assert/strict';
import { test } from 'node:test';
import { distanceM } from '../src/geo.js';
import { Room } from '../src/game.js';

const HOME = { lat: 40, lng: -75, accuracy: 5 };
const north = (meters) => ({ ...HOME, lat: HOME.lat + meters / 111_195 });

function setup({ players = 6, start = true, ...settings } = {}) {
  let time = 1_000_000;
  const room = new Room('TEST', () => time);
  const joined = Array.from({ length: players }, (_, i) => room.join(`P${i}`));
  const host = joined[0];
  room.updateSettings(host.id, { proximityMode: 'tag', ...settings });
  if (start) room.start(host.id);
  return {
    room, host, players: joined,
    wait: (sec) => { time += sec * 1000; },
    imposters: joined.filter((p) => p.role === 'imposter'),
    crew: joined.filter((p) => p.role === 'crewmate'),
  };
}

test('distance is about right', () => {
  assert.ok(Math.abs(distanceM(HOME, north(10)) - 10) < 0.05);
});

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
  const { room, imposters: [imp], crew, wait } = setup({ killCooldownSec: 30 });
  assert.throws(() => room.kill(imp.id, crew[0].id), /cooling down/);
  wait(30);
  room.kill(imp.id, crew[0].id);
  assert.equal(crew[0].alive, false);
  assert.throws(() => room.kill(imp.id, crew[1].id), /cooling down/);
});

test('crewmates cannot kill, and imposters cannot kill each other', () => {
  const { room, imposters, crew, wait } = setup({ players: 8, imposters: 2 });
  wait(60);
  assert.throws(() => room.kill(crew[0].id, crew[1].id));
  assert.throws(() => room.kill(imposters[0].id, imposters[1].id), /out of range/);
});

test('GPS kills need the victim nearby with a recent location', () => {
  const { room, imposters: [imp], crew: [near, far, noGps], wait } = setup({ proximityMode: 'gps', killRangeM: 8 });
  wait(60);
  room.updatePosition(imp.id, HOME);
  room.updatePosition(near.id, north(5));
  room.updatePosition(far.id, north(20));
  assert.deepEqual(room.viewFor(imp.id).imposter.targets.map((t) => t.id), [near.id]);
  assert.throws(() => room.kill(imp.id, far.id), /out of range/);
  assert.throws(() => room.kill(imp.id, noGps.id), /out of range/);
  wait(61); // locations are now stale
  assert.throws(() => room.kill(imp.id, near.id), /out of range/);
  room.updatePosition(imp.id, HOME);
  room.updatePosition(near.id, north(5));
  room.kill(imp.id, near.id);
  assert.equal(near.isBody, true);
});

test('a kill stays secret until the body is reported', () => {
  const { room, imposters: [imp], crew, wait } = setup();
  wait(60);
  const before = JSON.stringify(room.viewFor(crew[1].id));
  room.kill(imp.id, crew[0].id);
  assert.equal(JSON.stringify(room.viewFor(crew[1].id)), before);
  assert.equal(room.viewFor(crew[1].id).imposter, null);
  assert.ok(!before.includes('"imposter"}'), 'no roles leak');
  assert.throws(() => room.completeTask(crew[0].id, crew[0].tasks[0].id), /body/);
  room.report(crew[1].id, crew[0].id);
  assert.equal(room.phase, 'meeting');
  assert.equal(room.viewFor(crew[1].id).meeting.bodyName, crew[0].name);
});

test('a false report has a cooldown', () => {
  const { room, imposters: [imp], crew, wait } = setup();
  wait(60);
  room.kill(imp.id, crew[0].id);
  assert.throws(() => room.report(crew[1].id, crew[2].id), /not a body/);
  assert.throws(() => room.report(crew[1].id, crew[0].id), /Wait/);
  wait(30);
  room.report(crew[1].id, crew[0].id);
});

test('voting out the last imposter wins the game for the crew', () => {
  const { room, host, players, imposters: [imp], crew } = setup();
  room.emergency(crew[0].id);
  room.startVoting(host.id);
  for (const p of players) room.vote(p.id, imp.id);
  assert.equal(room.meeting.outcome.wasImposter, true);
  room.resume(host.id);
  assert.equal(room.result.winner, 'crewmates');
});

test('ties and timeouts eject nobody, and play goes on', () => {
  const { room, host, crew, wait } = setup();
  room.emergency(crew[0].id);
  room.startVoting(host.id);
  room.vote(crew[0].id, crew[1].id);
  room.vote(crew[1].id, crew[0].id);
  assert.throws(() => room.vote(crew[1].id, 'skip'), /already voted/);
  wait(120);
  room.tick();
  assert.equal(room.meeting.outcome.tied, true);
  room.resume(host.id);
  assert.equal(room.phase, 'playing');
  assert.throws(() => room.emergency(crew[0].id), /no emergency/);
});

test('crew wins by finishing tasks, and fake tasks do not count', () => {
  const { room, imposters: [imp], crew } = setup({ tasksPerPlayer: 1 });
  room.completeTask(imp.id, imp.tasks[0].id);
  assert.equal(room.taskProgress().done, 0);
  for (const p of crew) room.completeTask(p.id, p.tasks[0].id);
  assert.equal(room.result.winner, 'crewmates');
});

test('imposters win when they match the crew', () => {
  const { room, imposters: [imp], crew, wait } = setup({ players: 4 });
  for (const victim of crew.slice(0, 2)) {
    wait(60);
    room.kill(imp.id, victim.id);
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
  const { room, imposters: [imp], crew, wait } = setup();
  wait(60);
  room.kill(imp.id, crew[0].id);
  const loaded = Room.load(JSON.parse(JSON.stringify(room.save())), room.now);
  assert.ok([...loaded.players.values()].every((p) => !p.connected));
  for (const p of room.players.values()) loaded.reconnect(p.token);
  for (const id of room.players.keys()) assert.deepEqual(loaded.viewFor(id), room.viewFor(id));
});
