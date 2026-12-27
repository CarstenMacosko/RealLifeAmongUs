// Talks to the game server, and reconnects when the phone loses signal.
const PING_MS = 15_000;
const REPLY_TIMEOUT_MS = 8_000;
const FAILED = { ok: false, error: 'Could not reach the game. Check your connection' };

export class Connection {
  #socket = null;
  #waiting = new Map(); // message id -> function that receives the reply
  #nextId = 1;
  #session = null; // { code, token } once we are in a game
  #retryTimer;
  #retries = 0;
  #pingTimer;
  #connecting = false;
  #clock = { offset: 0, trip: Infinity }; // server time minus ours, from the quickest ping

  /** handlers: { joined(), state(message), removed(), offline(), scan(orders) } */
  constructor(baseUrl, handlers) {
    this.baseUrl = baseUrl.replace(/^http/, 'ws');
    this.handlers = handlers;
  }

  create(name) {
    return this.#enter('NEW', 'create', { name });
  }
  join(code, name) {
    return this.#enter(encodeURIComponent(String(code).trim() || '-'), 'join', { name });
  }

  /** Go back to a game we were already in. */
  async resume(session) {
    this.#session = session;
    this.#connecting = true;
    const reply = await this.#enter(session.code, 'join', { token: session.token });
    this.#connecting = false;
    if (this.#session !== session) return;
    if (reply.ok) this.#retries = 0;
    else if (reply === FAILED) this.#retryLater();
    else this.#removed();
  }

  /** Phones cut connections in the background, so check when we come back. */
  wake() {
    if (!this.#session || this.#connecting) return;
    if (this.#socket?.readyState === WebSocket.OPEN) this.#ping();
    else this.resume(this.#session);
  }

  /** What time it is on the server, in milliseconds. */
  serverNow() {
    return Date.now() + this.#clock.offset;
  }

  /** The quicker a ping comes back, the better it tells us the server's time. */
  async syncClock() {
    this.#clock.trip = Infinity;
    for (let i = 0; i < 6; i++) await this.#ping();
  }

  /** Forget the game and hang up. */
  close() {
    this.#session = null;
    clearTimeout(this.#retryTimer);
    this.#hangUp();
  }

  send(event, data) {
    const socket = this.#socket;
    if (socket?.readyState !== WebSocket.OPEN) return Promise.resolve(FAILED);
    const id = this.#nextId++;
    return new Promise((resolve) => {
      const finish = (reply) => {
        clearTimeout(timer);
        this.#waiting.delete(id);
        resolve(reply);
      };
      const timer = setTimeout(() => finish(FAILED), REPLY_TIMEOUT_MS);
      this.#waiting.set(id, finish);
      socket.send(JSON.stringify({ id, event, data }));
    });
  }

  async #enter(path, event, data) {
    clearTimeout(this.#retryTimer);
    if (!(await this.#open(path))) {
      // A bad code gets refused before it connects, just like having no signal.
      return /^([a-z]{4}|new)$/i.test(path) ? FAILED : { ok: false, error: 'Game codes are 4 letters' };
    }
    const reply = await this.send(event, data);
    if (reply.ok) {
      this.#session = { code: reply.code, token: reply.token };
      this.handlers.joined?.(); // also after every reconnect
    } else this.#hangUp();
    return reply;
  }

  #open(path) {
    this.#hangUp();
    const socket = new WebSocket(`${this.baseUrl}/ws/${path}`);
    this.#socket = socket;
    socket.addEventListener('message', (e) => {
      if (socket !== this.#socket) return;
      const message = JSON.parse(e.data);
      if (message.id) this.#waiting.get(message.id)?.(message.reply);
      else if (message.event === 'state') this.handlers.state(message.data);
      else if (message.event === 'scan') this.handlers.scan?.(message.data);
      else if (message.event === 'removed') this.#removed();
    });
    this.#pingTimer = setInterval(() => this.#ping(), PING_MS);
    return new Promise((resolve) => {
      const timer = setTimeout(() => socket.close(), REPLY_TIMEOUT_MS);
      socket.addEventListener('open', () => { clearTimeout(timer); resolve(true); });
      socket.addEventListener('close', () => {
        clearTimeout(timer);
        resolve(false);
        if (socket === this.#socket) this.#lost();
      });
    });
  }

  async #ping() {
    const socket = this.#socket;
    if (socket?.readyState !== WebSocket.OPEN) return;
    const sent = Date.now();
    const reply = await this.send('ping');
    const trip = Date.now() - sent;
    if (reply.ok && trip <= this.#clock.trip) this.#clock = { offset: reply.now - (sent + trip / 2), trip };
    if (!reply.ok && socket === this.#socket) this.#lost();
  }

  #lost() {
    this.#hangUp();
    if (!this.#session || this.#connecting) return;
    this.handlers.offline?.();
    this.#retryLater();
  }

  #retryLater() {
    const session = this.#session;
    const wait = Math.min(10_000, 500 * 2 ** this.#retries++) * (0.5 + Math.random() / 2);
    clearTimeout(this.#retryTimer);
    this.#retryTimer = setTimeout(() => session === this.#session && this.resume(session), wait);
  }

  #removed() {
    this.close();
    this.handlers.removed();
  }

  #hangUp() {
    clearInterval(this.#pingTimer);
    const socket = this.#socket;
    this.#socket = null;
    socket?.close();
    for (const finish of [...this.#waiting.values()]) finish(FAILED);
  }
}
