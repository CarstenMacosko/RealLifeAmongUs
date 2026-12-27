// The phone screens. The server sends us a "view" (see viewFor in game.js),
// and render() draws the whole screen from it.
import { Connection } from './connection.js';
import * as device from './device.js';

const app = document.getElementById('app');
const params = new URLSearchParams(location.search);
// Add ?dev to the address to use several tabs as different players.
const storage = params.has('dev') ? sessionStorage : localStorage;

let view = null; // latest state from the server
let clockOffset = 0; // server time minus this phone's time
let sheet = null; // open overlay: null | 'secret' | 'report'
let confirming = null; // the button waiting for a second tap
let confirmTimer;
const drafts = { name: storage.getItem('name') ?? '', code: params.get('room') ?? '', task: '' };

// ---------- Helpers ----------

/** Make an element: h('button', { class: 'big', onclick: fn }, 'Text', child) */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key in el && key !== 'list') el[key] = value;
    else el.setAttribute(key, value);
  }
  if (props.class) el.className = props.class;
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

let toastTimer;
function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3500);
}

async function act(type, data = {}) {
  const reply = await connection.send('act', { ...data, type });
  // A lost location doesn't matter, the next one is seconds away.
  if (!reply.ok && type !== 'position') toast(reply.error);
  return reply.ok;
}

const secondsLeft = (at) => Math.max(0, Math.ceil((at - Date.now() - clockOffset) / 1000));
const clock = (at) => {
  const s = secondsLeft(at);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** A button that asks for a second tap, so nobody does it by accident. */
function confirmButton(key, label, props, onConfirm) {
  const armed = confirming === key;
  return h('button', {
    ...props,
    onclick: () => {
      clearTimeout(confirmTimer);
      if (armed) {
        confirming = null;
        onConfirm();
      } else {
        confirming = key;
        confirmTimer = setTimeout(() => { confirming = null; render(); }, 3000);
      }
      render();
    },
  }, armed ? 'Tap again to confirm' : label);
}

/** An input that keeps its text when the screen is redrawn. */
const draftInput = (key, props) =>
  h('input', { id: `draft-${key}`, value: drafts[key], oninput: (e) => { drafts[key] = e.target.value; }, ...props });

const isHost = () => view.hostId === view.me.id;
const hostName = () => view.players.find((p) => p.id === view.hostId)?.name ?? 'the host';

// ---------- Joining ----------

async function enter(attempt) {
  const reply = await attempt;
  if (!reply.ok) return toast(reply.error);
  storage.setItem('session', JSON.stringify({ code: reply.code, token: reply.token }));
  storage.setItem('name', drafts.name);
}

function forgetGame() {
  storage.removeItem('session');
  connection.close();
  view = null;
  sheet = null;
  confirming = null;
  device.stopGps();
  render();
}

function onState(message) {
  const before = view;
  view = message.view;
  clockOffset = message.now - Date.now();

  if (view.phase !== before?.phase) {
    sheet = null;
    confirming = null;
    if (view.phase === 'meeting' && before) device.meetingAlarm();
  }
  if (view.me.isBody && !before?.me.isBody) {
    sheet = null;
    device.deathBuzz();
  }
  if (view.settings.proximityMode === 'gps') device.startGps((fix) => act('position', fix), render);
  else device.stopGps();
  device.keepScreenOn();
  render();
}

const connection = new Connection(location.origin, {
  state: onState,
  removed: forgetGame,
  offline: () => toast('Lost connection. Reconnecting…'),
});
const savedSession = JSON.parse(storage.getItem('session') ?? 'null');
if (savedSession) connection.resume(savedSession);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  connection.wake();
  if (view) device.keepScreenOn();
});
window.addEventListener('online', () => connection.wake());
document.addEventListener('click', device.unlockSound);

// ---------- Screens ----------

function homeScreen() {
  return [
    h('h1', {}, '🚀 Real Life Among Us'),
    h('form', {
      class: 'card stack',
      onsubmit: (e) => { e.preventDefault(); enter(connection.join(drafts.code, drafts.name)); },
    },
      h('label', { htmlFor: 'draft-name' }, 'Your name'),
      draftInput('name', { maxLength: 16, autocomplete: 'off' }),
      h('label', { htmlFor: 'draft-code' }, 'Game code'),
      draftInput('code', { maxLength: 4, autocomplete: 'off', autocapitalize: 'characters' }),
      h('button', { class: 'primary big', type: 'submit' }, 'Join game')),
    h('p', { class: 'center dim' }, 'Nobody made a game yet?'),
    h('button', { onclick: () => enter(connection.create(drafts.name)) }, 'Create a new game'),
  ];
}

function gpsCard() {
  if (view.settings.proximityMode !== 'gps') return null;
  const text = {
    off: 'Starting GPS…',
    waiting: 'Finding your location… Tap Allow if your phone asks.',
    ok: `GPS is on, accurate to about ${Math.round(device.gpsAccuracy() ?? 0)} m`,
    denied: 'Location is blocked. Allow it for this site in your phone settings, then reload.',
    insecure: 'GPS needs an https:// link. Ask the host for the share link.',
  }[device.gpsStatus];
  return h('p', { class: 'center dim' }, `📍 ${text}`);
}

const SETTING_LABELS = {
  imposters: 'Imposters',
  killCooldownSec: 'Kill cooldown (sec)',
  killRangeM: 'Kill range (meters)',
  tasksPerPlayer: 'Tasks each',
  votingSec: 'Voting time (sec)',
  emergencyMeetings: 'Emergency meetings each',
};

function settingRow(key) {
  const value = view.settings[key];
  const [, min, max] = view.settingLimits[key];
  const step = key === 'votingSec' ? 15 : key === 'killCooldownSec' ? 5 : 1;
  const change = (by) => act('settings', { changes: { [key]: Math.min(max, Math.max(min, value + by)) } });
  const button = (label, by, disabled) =>
    h('button', { class: 'small', disabled, onclick: () => change(by), ariaLabel: `${label} ${SETTING_LABELS[key]}` }, by < 0 ? '−' : '+');
  return h('div', { class: 'row' },
    h('span', { class: 'grow' }, SETTING_LABELS[key]),
    isHost() && button('Decrease', -step, value <= min),
    h('strong', {}, String(value)),
    isHost() && button('Increase', step, value >= max));
}

function lobbyScreen() {
  const host = isHost();
  const { settings, players } = view;
  const gpsMode = settings.proximityMode === 'gps';
  return [
    h('div', { class: 'card' },
      h('p', { class: 'center dim' }, 'Game code'),
      h('div', { class: 'code' }, view.code),
      h('img', { class: 'qr', src: `/qr/${view.code}`, alt: 'QR code that opens this game' }),
      h('p', { class: 'center dim' }, 'Scan with your camera to join')),
    gpsCard(),
    h('div', { class: 'card' },
      h('h2', {}, `Players (${players.length})`),
      players.map((p) => h('div', { class: 'row' },
        h('span', { class: 'grow' }, p.name, p.id === view.me.id ? ' (you)' : '', p.id === view.hostId ? ' 👑' : ''),
        !p.connected && h('span', { class: 'tag bad' }, 'offline'),
        gpsMode && h('span', { class: p.gps ? 'tag' : 'tag bad' }, p.gps ? 'GPS ✓' : 'no GPS'),
        host && p.id !== view.me.id &&
          confirmButton(`kick-${p.id}`, 'Remove', { class: 'small' }, () => act('kick', { playerId: p.id }))))),
    h('div', { class: 'card' },
      h('h2', {}, 'Settings'),
      h('div', { class: 'stack' },
        h('label', { htmlFor: 'mode' }, 'How kills work'),
        h('select', {
          id: 'mode', disabled: !host,
          onchange: (e) => act('settings', { changes: { proximityMode: e.target.value } }),
        },
          h('option', { value: 'gps', selected: gpsMode }, 'GPS range (outdoors)'),
          h('option', { value: 'tag', selected: !gpsMode }, 'Tag them by hand (indoors)'))),
      Object.keys(SETTING_LABELS).filter((k) => gpsMode || k !== 'killRangeM').map(settingRow),
      h('label', { class: 'row' },
        h('span', { class: 'grow' }, "Reveal an ejected player's role"),
        h('input', {
          type: 'checkbox', style: 'width:24px;min-height:24px', disabled: !host, checked: settings.revealEjectedRole,
          onchange: (e) => act('settings', { changes: { revealEjectedRole: e.target.checked } }),
        }))),
    h('div', { class: 'card' },
      h('h2', {}, `Task pool (${view.taskPool.length})`),
      view.taskPool.map((t) => h('div', { class: 'row' },
        h('span', { class: 'grow' }, t.name),
        host && h('button', { class: 'small', ariaLabel: `Remove task: ${t.name}`, onclick: () => act('removeTask', { taskId: t.id }) }, '✕'))),
      host && h('form', {
        class: 'row',
        onsubmit: async (e) => {
          e.preventDefault();
          if (await act('addTask', { name: drafts.task })) { drafts.task = ''; render(); }
        },
      },
        draftInput('task', { class: 'grow', maxLength: 80, placeholder: 'Add a task', ariaLabel: 'New task', autocomplete: 'off' }),
        h('button', { type: 'submit' }, 'Add'))),
    host
      ? h('button', { class: 'primary big', disabled: players.length < view.minPlayers, onclick: () => act('start') },
          players.length < view.minPlayers ? `Need ${view.minPlayers - players.length} more to start` : 'Start game')
      : h('p', { class: 'center' }, `Waiting for ${hostName()} to start`),
    leaveButton(),
  ];
}

const leaveButton = () => confirmButton('leave', 'Leave game', {}, () => act('leave'));

function progressCard() {
  const { done, total } = view.progress;
  return h('div', { class: 'card stack' },
    h('div', { class: 'row' }, h('strong', { class: 'grow' }, 'Crew tasks'), h('span', {}, `${done} / ${total}`)),
    h('div', { class: 'bar' }, h('div', { style: `width:${total ? (100 * done) / total : 0}%` })));
}

// Imposters and crewmates see the same main screen, so a glance at someone's
// phone gives nothing away. Everything secret is behind "My secret role".
function playingScreen() {
  const { me } = view;
  if (me.isBody) {
    return [h('div', { class: 'full' },
      h('div', { class: 'emoji' }, '💀'),
      h('h1', {}, 'You were killed'),
      h('p', {}, 'Lie down right where you are and stay quiet.'),
      h('p', { class: 'dim' }, 'Keep this page open. Your phone will buzz when a meeting starts.'))];
  }
  return [
    !me.alive && h('p', { class: 'card center' }, me.role === 'crewmate'
      ? '👻 You are a ghost. You can still finish your tasks, but no talking!'
      : '👻 You are a ghost. No talking!'),
    progressCard(),
    h('div', { class: 'card' },
      h('h2', {}, 'Your tasks'),
      me.tasks.map((t) => h('div', { class: 'row' },
        h('span', { class: t.done ? 'grow done' : 'grow' }, t.name),
        t.done ? '✅' : confirmButton(`task-${t.id}`, 'Done', { class: 'small' }, () => act('completeTask', { taskId: t.id }))))),
    me.alive && h('button', { class: 'danger big', onclick: () => { sheet = 'report'; render(); } }, '📣 Report a body'),
    me.alive && me.emergenciesLeft > 0 &&
      confirmButton('emergency', `🚨 Emergency meeting (${me.emergenciesLeft} left)`, {}, () => act('emergency')),
    h('button', { onclick: () => { sheet = 'secret'; render(); } }, '🤫 My secret role'),
    gpsCard(),
    playerStatusCard(),
  ];
}

function playerStatusCard() {
  const gpsMode = view.settings.proximityMode === 'gps';
  return h('details', { class: 'card', id: 'players', open: document.getElementById('players')?.open ?? false },
    h('summary', {}, 'Players'),
    view.players.map((p) => h('div', { class: 'row' },
      h('span', { class: p.knownDead ? 'grow dead' : 'grow' }, p.name),
      !p.connected && h('span', { class: 'tag bad' }, 'offline'),
      gpsMode && !p.gps && h('span', { class: 'tag bad' }, 'no GPS'),
      isHost() && p.id !== view.me.id &&
        confirmButton(`kick-${p.id}`, 'Remove', { class: 'small' }, () => act('kick', { playerId: p.id })))),
    leaveButton());
}

function closeButton() {
  return h('button', { class: 'big', onclick: () => { sheet = null; confirming = null; render(); } }, 'Close');
}

function reportSheet() {
  const cooling = secondsLeft(view.me.reportReadyAt);
  return [
    h('h1', {}, 'Whose body is it?'),
    h('p', { class: 'center dim' }, 'Only report a body you can see. A wrong report locks this for 30 seconds.'),
    cooling > 0 && h('p', { class: 'center' }, 'You can report again in ', h('span', { 'data-until': view.me.reportReadyAt }, clock(view.me.reportReadyAt))),
    view.players.filter((p) => !p.knownDead && p.id !== view.me.id).map((p) =>
      confirmButton(`report-${p.id}`, p.name, { class: 'big', disabled: cooling > 0 }, () => act('report', { playerId: p.id }))),
    closeButton(),
  ];
}

function secretSheet() {
  const { me, imposter } = view;
  if (!imposter) {
    return [
      h('h1', { class: 'crewmate' }, 'You are a crewmate'),
      h('p', { class: 'center' }, 'Finish your tasks and figure out who the imposters are.'),
      closeButton(),
    ];
  }
  const cooling = secondsLeft(imposter.killReadyAt) > 0;
  const gpsMode = view.settings.proximityMode === 'gps';
  return [
    h('h1', { class: 'imposter' }, 'You are an imposter'),
    h('p', { class: 'center dim' }, imposter.teammates.length ? `Your partners: ${imposter.teammates.join(', ')}` : 'You are on your own.'),
    me.alive && [
      cooling
        ? h('p', { class: 'center' }, 'Kill ready in ', h('strong', { 'data-until': imposter.killReadyAt }, clock(imposter.killReadyAt)))
        : h('p', { class: 'center' }, gpsMode ? 'Kill ready. Players in range:' : 'Kill ready. Tag someone, then tap their name:'),
      imposter.targets.map((t) =>
        confirmButton(`kill-${t.id}`, `🔪 ${t.name}`, { class: 'danger big', disabled: cooling }, () => act('kill', { playerId: t.id }))),
      !imposter.targets.length && h('p', { class: 'center dim' }, 'Nobody is close enough.'),
    ],
    h('p', { class: 'center dim' }, 'Your task list is fake. Pretend to do it to blend in.'),
    closeButton(),
  ];
}

function meetingScreen() {
  const { meeting, me } = view;
  const heading = meeting.bodyName ? `${meeting.bodyName} is dead!` : 'Emergency meeting!';
  const others = meeting.deadNames.filter((n) => n !== meeting.bodyName);
  const intro = [
    h('h1', {}, meeting.bodyName ? '📣 ' : '🚨 ', heading),
    h('p', { class: 'center dim' }, meeting.bodyName ? `Reported by ${meeting.callerName}` : `Called by ${meeting.callerName}`),
    others.length > 0 && h('p', { class: 'center' }, `Also found dead: ${others.join(', ')}`),
  ];

  if (meeting.stage === 'gather') {
    return [...intro,
      h('p', { class: 'card center' }, 'Everybody come together. If you were a body, you can get up now.'),
      isHost()
        ? h('button', { class: 'primary big', onclick: () => act('startVoting') }, 'Everyone is here, start voting')
        : h('p', { class: 'center dim' }, `${hostName()} starts the vote when everyone is here`)];
  }

  if (meeting.stage === 'voting') {
    const canVote = me.alive && !meeting.myVote;
    return [...intro,
      h('div', { class: 'timer', 'data-until': meeting.endsAt }, clock(meeting.endsAt)),
      h('p', { class: 'center' }, !me.alive ? "Ghosts can't vote or talk" : canVote ? 'Who is the imposter?' : 'Vote locked in'),
      view.players.filter((p) => !p.knownDead).map((p) =>
        confirmButton(`vote-${p.id}`,
          `${p.name}${meeting.votedIds.includes(p.id) ? ' (voted)' : ''}${meeting.myVote === p.id ? ' 👈' : ''}`,
          { class: 'big', disabled: !canVote }, () => act('vote', { playerId: p.id }))),
      confirmButton('vote-skip', `Skip vote${meeting.myVote === 'skip' ? ' 👈' : ''}`, { disabled: !canVote }, () => act('vote', { playerId: 'skip' }))];
  }

  const { outcome } = meeting;
  return [
    h('div', { class: 'full' },
      h('h1', {}, outcome.ejectedName ? `${outcome.ejectedName} was ejected` : 'Nobody was ejected'),
      outcome.wasImposter !== null && h('p', {}, outcome.wasImposter ? 'They were an imposter.' : 'They were not an imposter.'),
      outcome.tied && h('p', { class: 'dim' }, 'The vote was tied.')),
    h('div', { class: 'card' },
      h('h2', {}, 'Votes'),
      outcome.tally.length
        ? outcome.tally.map((t) => h('div', { class: 'row' }, h('span', { class: 'grow' }, t.name), h('strong', {}, String(t.votes))))
        : h('p', { class: 'dim' }, 'Nobody voted')),
    isHost()
      ? h('button', { class: 'primary big', onclick: () => act('resume') }, 'Keep playing')
      : h('p', { class: 'center dim' }, `Waiting for ${hostName()} to continue`),
  ];
}

function endedScreen() {
  const won = view.result.winner === (view.me.role === 'imposter' ? 'imposters' : 'crewmates');
  return [
    h('div', { class: 'full' },
      h('div', { class: 'emoji' }, won ? '🏆' : '😵'),
      h('h1', { class: view.result.winner === 'imposters' ? 'imposter' : 'crewmate' },
        view.result.winner === 'imposters' ? 'Imposters win' : 'Crewmates win'),
      h('p', {}, view.result.reason)),
    h('div', { class: 'card' },
      view.players.map((p) => h('div', { class: 'row' },
        h('span', { class: p.knownDead ? 'grow dead' : 'grow' }, p.name),
        h('span', { class: p.role }, p.role)))),
    isHost()
      ? h('button', { class: 'primary big', onclick: () => act('playAgain') }, 'Back to lobby')
      : h('p', { class: 'center dim' }, `Waiting for ${hostName()} to go back to the lobby`),
    leaveButton(),
  ];
}

// ---------- Drawing ----------

const SCREENS = { lobby: lobbyScreen, playing: playingScreen, meeting: meetingScreen, ended: endedScreen };

// Redrawing between finger down and finger up would lose the tap, so wait.
let touching = false;
let renderWaiting = false;
document.addEventListener('pointerdown', () => { touching = true; });
for (const event of ['pointerup', 'pointercancel']) {
  document.addEventListener(event, () => setTimeout(() => {
    touching = false;
    if (renderWaiting) render();
  }, 50));
}

function render() {
  renderWaiting = touching;
  if (touching) return;

  // Redrawing replaces every element, so remember where the player was typing.
  const active = document.activeElement?.id;
  const caret = document.activeElement?.selectionStart;
  const scroll = document.querySelector('.sheet')?.scrollTop ?? 0;

  const screen = view ? SCREENS[view.phase]() : homeScreen();
  if (sheet && view?.phase === 'playing') {
    const content = sheet === 'secret' ? secretSheet() : reportSheet();
    screen.push(h('div', { class: 'sheet' }, h('div', {}, content)));
  }
  app.replaceChildren(...screen.flat(Infinity).filter(Boolean));
  document.body.classList.toggle('is-body', Boolean(view?.me.isBody));

  const sheetEl = document.querySelector('.sheet');
  if (sheetEl) sheetEl.scrollTop = scroll;
  if (active?.startsWith('draft-')) {
    const input = document.getElementById(active);
    input?.focus();
    input?.setSelectionRange(caret, caret);
  }
}

setInterval(() => {
  let finished = false;
  for (const el of document.querySelectorAll('[data-until]')) {
    const text = clock(Number(el.dataset.until));
    if (el.textContent !== text) {
      el.textContent = text;
      finished ||= text === '0:00';
    }
  }
  if (finished) render(); // turns cooled-down buttons back on
}, 250);

render();
