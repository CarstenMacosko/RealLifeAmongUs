// Plays a short game over real connections, against a local copy of Cloudflare.
// Set GAME_URL to test a server that is already running.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { unstable_startWorker as startWorker } from 'wrangler';
import { Connection } from '../public/connection.js';

let worker;
let url = process.env.GAME_URL;
const clients = [];
before(async () => {
  if (url) return;
  worker = await startWorker({
    config: 'wrangler.jsonc',
    dev: { server: { port: 0 }, inspector: false, persist: false, watch: false },
  });
  url = (await worker.url).origin;
});
after(async () => {
  clients.forEach((c) => c.connection.close());
  await worker?.dispose();
});

function connect() {
  const client = { view: null, removed: false };
  client.connection = new Connection(url, {
    state: (m) => { client.view = m.view; },
    removed: () => { client.removed = true; },
  });
  client.act = (type, data) => client.connection.send('act', { type, ...data });
  clients.push(client);
  return client;
}
async function until(condition) {
  for (let i = 0; i < 500; i++) {
    if (condition()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail('timed out');
}

test('create, join, start, reconnect, and leave', async () => {
  const host = connect();
  assert.match((await connect().connection.create('  ')).error, /Enter a name/);
  const { code, ok } = await host.connection.create('Host');
  assert.ok(ok);
  assert.match((await connect().connection.join('nope!', 'X')).error, /4 letters/);
  assert.match((await connect().connection.join('IIII', 'X')).error, /No game/);

  const others = [connect(), connect(), connect()];
  const replies = [];
  for (const [i, c] of others.entries()) {
    replies.push(await c.connection.join(code.toLowerCase(), `Cousin ${i}`));
  }
  assert.equal((await others[0].act('start')).ok, false);
  assert.equal((await host.act('toString')).ok, false);
  assert.equal((await host.act('start')).ok, true);
  await until(() => others.every((c) => c.view?.phase === 'playing'));

  others[0].connection.close();
  await until(() => host.view.players.some((p) => !p.connected));
  const back = connect();
  await back.connection.resume({ code, token: replies[0].token });
  await until(() => back.view?.me.name === 'Cousin 0');

  // Opening the game on a second screen takes over from the first.
  const second = connect();
  await second.connection.resume({ code, token: replies[0].token });
  await until(() => second.view && back.removed);

  await others[1].act('leave');
  await until(() => host.view.players.length === 3 && others[1].removed);
});

test('serves the page and a QR code', async () => {
  assert.match(await (await fetch(url)).text(), /Real Life Among Us/);
  const qr = await fetch(`${url}/qr/ABCD`);
  assert.match(await qr.text(), /<svg/);
  assert.equal((await fetch(`${url}/qr/not-a-code`)).status, 404);
});
