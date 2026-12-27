import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Room } from '../src/game.js';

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
      room.kill(killer.id, victim.id);
      room.answerKill(victim.id, true);
    },
    wait: (sec) => { time += sec * 1000; },
    yetis: joined.filter((p) => p.role === 'yeti'),
    crew: joined.filter((p) => p.role === 'snow'),
  };
}

test('start picks the right number of yetis and hands out tasks', () => {
  const { yetis, players } = setup({ players: 8, yetis: 2, tasksPerPlayer: 3 });
  assert.equal(yetis.length, 2);
  assert.ok(players.every((p) => p.tasks.length === 3));
});

test('needs enough players, and only the host can start', () => {
  const small = setup({ players: 3, start: false });
  assert.throws(() => small.room.start(small.host.id), /at least 4/);
  const { room, players } = setup({ start: false });
  assert.throws(() => room.start(players[1].id), /Only the host/);
});

test('kills respect the cooldown', () => {
  const { kill, yetis: [imp], crew, wait } = setup({ killCooldownSec: 30 });
  assert.throws(() => kill(imp, crew[0]), /cooling down/);
  wait(30);
  kill(imp, crew[0]);
  assert.equal(crew[0].alive, false);
  assert.throws(() => kill(imp, crew[1]), /cooling down/);
});

test('snows cannot kill, and yetis cannot kill each other', () => {
  const { room, yetis, crew, wait } = setup({ players: 8, yetis: 2 });
  wait(60);
  assert.throws(() => room.kill(crew[0].id, crew[1].id));
  assert.throws(() => room.kill(yetis[0].id, yetis[1].id), /can't freeze them/);
});

test('saying no cancels the kill but keeps the cooldown', () => {
  const { room, yetis: [imp], crew, wait } = setup();
  wait(60);
  room.kill(imp.id, crew[0].id);
  assert.equal(crew[0].alive, true);
  assert.equal(room.viewFor(imp.id).yeti.lastKill.status, 'waiting');
  room.answerKill(crew[0].id, false);
  assert.equal(crew[0].alive, true);
  assert.equal(room.viewFor(imp.id).yeti.lastKill.status, 'denied');
  assert.throws(() => room.kill(imp.id, crew[1].id), /cooling down/);
  assert.throws(() => room.answerKill(crew[1].id, true), /Nobody tagged you/);
  room.completeTask(crew[0].id, crew[0].tasks[0].id);
});

test('not answering in time counts as dead', () => {
  const { room, yetis: [imp], crew, wait } = setup();
  wait(60);
  room.kill(imp.id, crew[0].id);
  wait(19);
  assert.equal(room.tick(), false);
  assert.equal(crew[0].alive, true);
  wait(1);
  assert.equal(room.tick(), true);
  assert.equal(crew[0].isBody, true);
});

test('a tagged player must answer before doing anything, and is not told who did it', () => {
  const { room, yetis: [imp], crew, wait } = setup();
  wait(60);
  const others = () => JSON.stringify(room.viewFor(crew[1].id));
  const before = others();
  room.kill(imp.id, crew[0].id);
  assert.equal(others(), before, 'nobody else can tell');
  for (const action of [
    () => room.emergency(crew[0].id),
    () => room.report(crew[0].id, crew[1].id),
    () => room.completeTask(crew[0].id, crew[0].tasks[0].id),
  ]) assert.throws(action, /First answer/);
  const view = room.viewFor(crew[0].id);
  assert.ok(view.me.taggedUntil);
  assert.ok(!JSON.stringify({ ...view, players: [], hostId: null }).includes(imp.id));
});

test('a tagged player who has not answered can be reported, and dies when any meeting starts', () => {
  for (const reported of [true, false]) {
    const { room, yetis: [imp], crew, wait } = setup();
    wait(60);
    room.kill(imp.id, crew[0].id);
    if (reported) room.report(crew[1].id, crew[0].id);
    else room.emergency(crew[1].id);
    assert.equal(room.phase, 'meeting');
    assert.equal(crew[0].alive, false);
    assert.deepEqual(room.meeting.deadNames, [crew[0].name]);
    assert.equal(crew[0].taggedUntil, null);
  }
});

test('a kill stays secret until the body is reported', () => {
  const { room, kill, yetis: [imp], crew, wait } = setup();
  wait(60);
  const before = JSON.stringify(room.viewFor(crew[1].id));
  kill(imp, crew[0]);
  assert.equal(JSON.stringify(room.viewFor(crew[1].id)), before);
  assert.equal(room.viewFor(crew[1].id).yeti, null);
  assert.ok(!before.includes('"yeti"}'), 'no roles leak');
  assert.throws(() => room.completeTask(crew[0].id, crew[0].tasks[0].id), /frozen/);
  room.report(crew[1].id, crew[0].id);
  assert.equal(room.phase, 'meeting');
  assert.equal(room.viewFor(crew[1].id).meeting.bodyName, crew[0].name);
});

test('a false report has a cooldown', () => {
  const { room, kill, yetis: [imp], crew, wait } = setup();
  wait(60);
  kill(imp, crew[0]);
  assert.throws(() => room.report(crew[1].id, crew[2].id), /not frozen/);
  assert.throws(() => room.report(crew[1].id, crew[0].id), /Wait/);
  wait(30);
  room.report(crew[1].id, crew[0].id);
});

test('voting out the last yeti wins the game for the crew', () => {
  const { room, host, players, yetis: [imp], crew } = setup();
  room.emergency(crew[0].id);
  room.startVoting(host.id);
  for (const p of players) room.vote(p.id, imp.id);
  assert.equal(room.meeting.outcome.wasYeti, true);
  room.resume(host.id);
  assert.equal(room.result.winner, 'snows');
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
  const { room, yetis: [imp], crew } = setup({ tasksPerPlayer: 1 });
  room.completeTask(imp.id, imp.tasks[0].id);
  assert.equal(room.taskProgress().done, 0);
  for (const p of crew) room.completeTask(p.id, p.tasks[0].id);
  assert.equal(room.result.winner, 'snows');
});

test('yetis win when they match the crew', () => {
  const { room, kill, yetis: [imp], crew, wait } = setup({ players: 4 });
  for (const victim of crew.slice(0, 2)) {
    wait(60);
    kill(imp, victim);
  }
  assert.equal(room.result.winner, 'yetis');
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
  const { room, kill, yetis: [imp], crew, wait } = setup();
  wait(60);
  kill(imp, crew[0]);
  const loaded = Room.load(JSON.parse(JSON.stringify(room.save())), room.now);
  assert.ok([...loaded.players.values()].every((p) => !p.connected));
  for (const p of room.players.values()) loaded.reconnect(p.token);
  for (const id of room.players.keys()) assert.deepEqual(loaded.viewFor(id), room.viewFor(id));
});
