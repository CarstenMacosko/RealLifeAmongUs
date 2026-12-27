// Simulates a room full of phones, with real chirp sounds.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measureDistances, planChirps } from '../src/ranging.js';
import { scan } from './room-sim.js';

const near = (value, expected, within = 0.25) =>
  assert.ok(value !== undefined && Math.abs(value - expected) < within, `${value} should be near ${expected}`);

test('one target, at several distances', () => {
  for (const x of [0.5, 2, 3, 6]) near(scan({ hunter: { x: 0, y: 0 }, t: { x, y: 0 } }).distances.get('t'), x);
});

test('six targets at once, each with their own distance', () => {
  const spots = { a: [1, 0], b: [0, 2], c: [-2.6, 0], d: [0, -4], e: [5, 1], f: [1.2, 1.2] };
  const people = Object.fromEntries(Object.entries(spots).map(([id, [x, y]]) => [id, { x, y }]));
  people.c.rate = 44100;
  const { distances } = scan({ hunter: { x: 0, y: 0 }, ...people });
  for (const [id, [x, y]] of Object.entries(spots)) near(distances.get(id), Math.hypot(x, y));
});

test('still works when a third of the chirps are lost', () => {
  let found = 0;
  for (let i = 0; i < 12; i++) {
    const meters = scan({ hunter: { x: 0, y: 0 }, t: { x: 2, y: 0, lost: 0.33 } }).distances.get('t');
    if (meters === undefined) continue;
    near(meters, 2);
    found++;
  }
  assert.ok(found >= 10, `found ${found} of 12`);
});

test('someone out of earshot is not found, and does not confuse the rest', () => {
  const { distances } = scan({ hunter: { x: 0, y: 0 }, close: { x: 1.5, y: 0 }, gone: { x: 9, y: 0, lost: 1 } });
  near(distances.get('close'), 1.5);
  assert.equal(distances.has('gone'), false);
});

test('scans stay short, even with a big family', () => {
  assert.ok(planChirps(['a', 'b', 'c']).seconds < 4.5);
  assert.ok(planChirps(Array.from({ length: 19 }, (_, i) => `p${i}`)).seconds < 8);
});

test('reports with nothing in them are fine', () => {
  const plan = planChirps(['a']);
  assert.equal(measureDistances(plan, { own: [], heard: [] }, { a: { own: [], heard: [] } }).size, 0);
});
