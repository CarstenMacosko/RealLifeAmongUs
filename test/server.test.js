// Plays a short game over real connections.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { io } from 'socket.io-client';
import { createGameServer } from '../src/server.js';

let server;
let url;
const clients = [];
before(async () => {
  server = createGameServer();
  await new Promise((resolve) => server.http.listen(0, resolve));
  url = `http://localhost:${server.http.address().port}`;
});
after(() => {
  clients.forEach((c) => c.close());
  server.io.close();
});

function connect() {
  const socket = io(url, { forceNew: true });
  const client = { socket, view: null, close: () => socket.close() };
  socket.on('state', (m) => { client.view = m.view; });
  client.send = (event, data) => new Promise((resolve) => socket.emit(event, data, resolve));
  client.act = (type, data) => client.send('act', { type, ...data });
  clients.push(client);
  return client;
}
async function until(condition) {
  for (let i = 0; i < 200; i++) {
    if (condition()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail('timed out');
}

test('create, join, start, reconnect, and leave', async () => {
  const host = connect();
  const { code, ok } = await host.send('create', { name: 'Host' });
  assert.ok(ok);
  assert.equal((await connect().send('join', { code: 'nope', name: 'X' })).ok, false);

  const others = [connect(), connect(), connect()];
  const replies = [];
  for (const [i, c] of others.entries()) {
    replies.push(await c.send('join', { code: code.toLowerCase(), name: `Cousin ${i}` }));
  }
  assert.equal((await others[0].act('start')).ok, false);
  assert.equal((await host.act('toString')).ok, false);
  assert.equal((await host.act('start')).ok, true);
  await until(() => others.every((c) => c.view?.phase === 'playing'));

  others[0].close();
  await until(() => host.view.players.some((p) => !p.connected));
  const back = connect();
  assert.ok((await back.send('join', { code, token: replies[0].token })).ok);
  await until(() => back.view?.me.name === 'Cousin 0');

  await others[1].act('leave');
  await until(() => host.view.players.length === 3);
});

test('serves the page and a QR code', async () => {
  assert.match(await (await fetch(url)).text(), /Real Life Among Us/);
  assert.match(await (await fetch(`${url}/qr/ABCD`)).text(), /<svg/);
});
