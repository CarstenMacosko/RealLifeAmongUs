// The front door. Cloudflare serves the files in public/ by itself, and this
// code handles the rest: QR codes, and sending each phone to its game.
import QRCode from 'qrcode/lib/browser.js';

export { GameServer } from './game-server.js';

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O, they look like 1 and 0
const randomCode = () =>
  Array.from({ length: 4 }, () => CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)]).join('');

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const [, kind, rawCode = ''] = url.pathname.split('/');
    let code = rawCode.toUpperCase();
    if (code !== 'NEW' && !/^[A-Z]{4}$/.test(code)) return new Response('Not found', { status: 404 });

    if (kind === 'qr') {
      // Behind "npm run share", this header says the phone is really using https.
      const protocol = request.headers.get('x-forwarded-proto') ?? url.protocol.replace(':', '');
      const svg = await QRCode.toString(`${protocol}://${url.host}/?room=${code}`, { type: 'svg', margin: 1 });
      return new Response(svg, { headers: { 'content-type': 'image/svg+xml' } });
    }

    if (kind === 'ws') {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      if (code === 'NEW') {
        do code = randomCode();
        while (await env.GAMES.getByName(code).exists());
      }
      // Each game code gets its own GameServer.
      return env.GAMES.getByName(code).fetch(new Request(`${url.origin}/ws/${code}`, request));
    }
    return new Response('Not found', { status: 404 });
  },
};
