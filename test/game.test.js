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
    /** Start a meeting: the last crewmate is killed, and the first one finds them. */
    findBody: () => {
      const crew = joined.filter((p) => p.role === 'crewmate');
      time += 300_000;
      room.kill(joined.find((p) => p.role === 'imposter').id, crew.at(-1).id);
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
  wait(30);
  kill(imp, crew[0]);
  assert.equal(crew[0].alive, false);
  assert.throws(() => kill(imp, crew[1]), /cooling down/);
});

test('crewmates cannot kill, and imposters cannot kill each other', () => {
  const { room, imposters, crew, wait } = setup({ players: 8, imposters: 2 });
  wait(60);
  assert.throws(() => room.kill(crew[0].id, crew[1].id));
  assert.throws(() => room.kill(imposters[0].id, imposters[1].id), /can't kill them/);
});

test('saying no cancels the kill but keeps the cooldown', () => {
  const { room, imposters: [imp], crew, wait } = setup();
  wait(60);
  room.kill(imp.id, crew[0].id);
  assert.equal(crew[0].alive, true);
  assert.equal(room.viewFor(imp.id).imposter.lastKill.status, 'waiting');
  room.answerKill(crew[0].id, false);
  assert.equal(crew[0].alive, true);
  assert.equal(room.viewFor(imp.id).imposter.lastKill.status, 'denied');
  assert.throws(() => room.kill(imp.id, crew[1].id), /cooling down/);
  assert.throws(() => room.answerKill(crew[1].id, true), /Nobody tagged you/);
  room.completeTask(crew[0].id, crew[0].tasks[0].id);
});

test('not answering in time counts as dead', () => {
  const { room, imposters: [imp], crew, wait } = setup();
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
  const { room, imposters: [imp], crew, wait } = setup();
  wait(60);
  const others = () => JSON.stringify(room.viewFor(crew[1].id));
  const before = others();
  room.kill(imp.id, crew[0].id);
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
    room.kill(imposters[0].id, crew[0].id);
    room.answerKill(crew[0].id, true);
    room.kill(imposters[1].id, crew[1].id); // no answer yet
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
  const { room, host, players, findBody, imposters: [imp] } = setup();
  findBody();
  room.startVoting(host.id);
  for (const p of players) if (p.alive) room.vote(p.id, imp.id);
  assert.equal(room.meeting.outcome.wasImposter, true);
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
