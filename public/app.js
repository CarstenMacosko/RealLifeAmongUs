// The phone screens. The server sends us a "view" (see viewFor in game.js),
// and render() draws the whole screen from it.
import { Connection } from './connection.js';
import * as chirps from './chirps.js';
import * as device from './device.js';
import { closeFishing, openFishing } from './fishing.js';
import { face, HATS, hatOf, thumb } from './hats.js';
import { killedScene, votedOutScene } from './scenes.js';

const app = document.getElementById('app');
const params = new URLSearchParams(location.search);
// Add ?dev to the address to use several tabs as different players.
const storage = params.has('dev') ? sessionStorage : localStorage;

let view = null; // latest state from the server
let clockOffset = 0; // server time minus this phone's time
let sheet = null; // open overlay: null | 'secret' | 'report'
let confirming = null; // the button waiting for a second tap
let confirmTimer;
let killedAt = 0; // when this phone found out, for the ghost animation
let votesShownAt = 0; // when this phone saw who voted for whom
let votedOutAt = 0; // when the vote-out animation began
let voteFor = null; // the player (or 'skip') we tapped, but haven't confirmed
let pickByName = false; // the imposter opened the backup way to kill
const drafts = { name: storage.getItem('name') ?? '', code: params.get('room') ?? '', task: '', location: '' };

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
  if (!reply.ok) toast(reply.error);
  return reply.ok;
}

const secondsLeft = (at) => Math.max(0, Math.ceil((at - Date.now() - clockOffset) / 1000));
const plainSeconds = (at) => `${secondsLeft(at)}s`;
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

/** The host types here to say where a task is. It saves when they leave the box. */
function locationInput(task) {
  const key = `location-${task.id}`;
  return draftInput(key, {
    value: drafts[key] ?? task.location ?? '', maxLength: 30, placeholder: 'Where?', ariaLabel: `Location of ${task.name}`, autocomplete: 'off',
    onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
    onblur: async () => {
      if (redrawing) return; // they are still typing
      const location = drafts[key];
      if (location === undefined) return; // nothing was typed
      await act('setTaskLocation', { taskId: task.id, location });
      if (drafts[key] === location) delete drafts[key]; // show what the server saved
      render();
    },
  });
}

// Tasks that are won on the phone instead of being marked done.
const MINIGAMES = { fishing: { label: '🎣 Fish', open: openFishing } };

function taskButton(task) {
  const finish = () => act('completeTask', { taskId: task.id });
  const game = MINIGAMES[task.game];
  if (game) return h('button', { class: 'small primary', onclick: () => game.open(finish) }, game.label);
  return confirmButton(`task-${task.id}`, 'Done', { class: 'small' }, finish);
}

const taskText = (task) => [
  h('span', { class: task.done ? 'done' : '' }, task.name),
  task.location && h('span', { class: 'place' }, `📍 ${task.location}`),
];

const isHost = () => view.hostId === view.me.id;
const byId = (id) => view.players.find((p) => p.id === id);
const hostName = () => view.players.find((p) => p.id === view.hostId)?.name ?? 'the host';

// ---------- Joining ----------

async function enter(attempt) {
  turnOnMic(); // has to start from this tap
  const reply = await attempt;
  if (!reply.ok) return toast(reply.error);
  storage.setItem('session', JSON.stringify({ code: reply.code, token: reply.token }));
  storage.setItem('name', drafts.name);
}

function forgetGame() {
  storage.removeItem('session');
  connection.close();
  closeFishing();
  view = null;
  sheet = null;
  confirming = null;
  render();
}

function onState(message) {
  const before = view;
  view = message.view;
  clockOffset = message.now - Date.now();

  if (view.phase !== before?.phase) {
    pickByName = false;
    sheet = null;
    confirming = null;
    if (view.phase === 'meeting' && before) device.meetingAlarm();
  }
  if (view.me.taggedUntil && !before?.me.taggedUntil) {
    sheet = null;
    confirming = null;
    device.quietBuzz();
  }
  const stage = view.meeting?.stage;
  if (stage !== before?.meeting?.stage) {
    voteFor = null;
    if (stage === 'votes' && before) votesShownAt = Date.now();
    if (stage === 'result' && before) votedOutAt = Date.now();
  }
  if (view.me.isBody && before && !before.me.isBody) {
    killedAt = Date.now();
    sheet = null;
    if (!before.me.taggedUntil) device.quietBuzz(); // a tagged phone has buzzed already
  }
  if (view.phase !== 'playing' || view.me.taggedUntil || view.me.isBody) closeFishing();
  device.keepScreenOn();
  render();
}

const connection = new Connection(location.origin, {
  state: onState,
  joined: () => { reportMic(); connection.syncClock(); },
  removed: forgetGame,
  scan: async (orders) => act('scanReport', { scanId: orders.id, ...await chirps.answerScan(orders, orders.startsAt - connection.serverNow()) }),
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
document.addEventListener('click', () => {
  device.unlockSound();
  chirps.wake();
  // After a reload the microphone needs a tap before it can start again.
  if (view && chirps.wantedBefore() && chirps.status === 'off') turnOnMic();
});

// ---------- Microphone ----------

// The server forgets this whenever we disconnect.
function reportMic() {
  connection.send('act', { type: 'mic', on: chirps.status === 'on' });
}
async function turnOnMic() {
  const starting = chirps.turnOn();
  render();
  await starting;
  reportMic();
  render();
}
chirps.onChange(() => { reportMic(); render(); });

function micCard() {
  if (chirps.status === 'on') return h('p', { class: 'center dim' }, '🎤 Microphone is on. Keep your volume all the way up.');
  const problem = {
    blocked: 'Your microphone is blocked. Allow it for this site in your phone settings, then reload.',
    failed: 'The microphone did not start. Try again, or reload the page.',
  }[chirps.status];
  return h('div', { class: 'card stack' },
    h('p', {}, problem ?? 'Phones find out who is close by with chirps you can barely hear. Nothing is recorded or sent.'),
    h('button', { class: 'primary', disabled: chirps.status === 'starting', onclick: turnOnMic },
      chirps.status === 'starting' ? 'Starting…' : '🎤 Turn on the microphone'));
}

// ---------- Screens ----------

function homeScreen() {
  return [
    h('div', { class: 'logo' },
      h('div', { class: 'emoji' }, '☃️'),
      h('h1', {}, 'Snow One Is Safe'),
      h('p', {}, 'Somebody in the Snow family is secretly an abominable snowman')),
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

const SETTING_LABELS = {
  imposters: 'Imposters',
  killCooldownSec: 'Kill cooldown (sec)',
  killRangeM: 'Kill range (meters)',
  tasksPerPlayer: 'Tasks each',
  votingSec: 'Voting time (sec)',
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
  return [
    h('div', { class: 'card' },
      h('p', { class: 'center dim' }, 'Game code'),
      h('div', { class: 'code' }, view.code),
      h('img', { class: 'qr', src: `/qr/${view.code}`, alt: 'QR code that opens this game' }),
      h('p', { class: 'center dim' }, 'Scan with your camera to join')),
    micCard(),
    h('div', { class: 'card' },
      h('h2', {}, `Players (${players.length})`),
      players.map((p) => h('div', { class: 'row' },
        face(p),
        h('span', { class: 'grow' }, p.name, p.id === view.me.id ? ' (you)' : '', p.id === view.hostId ? ' 👑' : ''),
        !p.connected && h('span', { class: 'tag bad' }, 'offline'),
        p.connected && h('span', { class: p.mic ? 'tag' : 'tag bad' }, p.mic ? '🎤 ✓' : 'no mic'),
        host && p.id !== view.me.id &&
          confirmButton(`kick-${p.id}`, 'Remove', { class: 'small' }, () => act('kick', { playerId: p.id }))))),
    h('div', { class: 'card' },
      h('h2', {}, 'Settings'),
      Object.keys(SETTING_LABELS).map(settingRow),
      h('label', { class: 'row' },
        h('span', { class: 'grow' }, 'Chirp sound'),
        h('select', { disabled: !host, onchange: (e) => act('settings', { changes: { chirpSound: e.target.value } }) },
          h('option', { value: 'silent', selected: settings.chirpSound === 'silent' }, 'Silent'),
          h('option', { value: 'quiet', selected: settings.chirpSound === 'quiet' }, 'Near-silent, works better'))),
      h('label', { class: 'row' },
        h('span', { class: 'grow' }, "Reveal if a voted-out player was an imposter"),
        h('input', {
          type: 'checkbox', style: 'width:24px;min-height:24px', disabled: !host, checked: settings.revealEjectedRole,
          onchange: (e) => act('settings', { changes: { revealEjectedRole: e.target.checked } }),
        }))),
    h('div', { class: 'card' },
      h('h2', {}, `Task pool (${view.taskPool.length})`),
      view.taskPool.map((t) => h('div', { class: 'row' },
        h('div', { class: 'grow' }, host ? [t.name, locationInput(t)] : taskText(t)),
        host && h('button', { class: 'small', ariaLabel: `Remove task: ${t.name}`, onclick: () => act('removeTask', { taskId: t.id }) }, '✕'))),
      host && h('form', {
        class: 'stack new-task',
        onsubmit: async (e) => {
          e.preventDefault();
          if (await act('addTask', { name: drafts.task, location: drafts.location })) {
            drafts.task = '';
            drafts.location = '';
            render();
          }
        },
      },
        draftInput('task', { maxLength: 80, placeholder: 'New task', ariaLabel: 'New task', autocomplete: 'off' }),
        draftInput('location', { maxLength: 30, placeholder: 'Where?', ariaLabel: 'New task location', autocomplete: 'off' }),
        h('button', { type: 'submit' }, 'Add task'))),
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
    h('div', { class: 'row' }, h('strong', { class: 'grow' }, 'Crewmate tasks'), h('span', {}, `${done} / ${total}`)),
    h('div', { class: 'bar' }, h('div', { style: `width:${total ? (100 * done) / total : 0}%` })));
}

// Imposters and crewmates see the same main screen, so a glance at someone's
// phone gives nothing away. Everything secret is behind "My secret role".
/** 5, 4, 3, 2, 1 on every phone. The timer at the bottom of this file keeps it going. */
function countdownScreen() {
  return [h('div', { class: 'full countdown' },
    h('p', {}, 'The game starts in'),
    h('div', { class: 'count', 'data-count': view.startsAt }, String(secondsLeft(view.startsAt))),
    h('p', {}, 'Hide your screen! Then tap My secret role to see if you are a crewmate or an imposter.'))];
}

function playingScreen() {
  if (secondsLeft(view.startsAt) > 0) return countdownScreen();
  const { me } = view;
  if (me.taggedUntil) {
    return [h('div', { class: 'full' },
      h('h1', {}, 'Were you just tagged?'),
      h('div', { class: 'timer', 'data-until': me.taggedUntil }, clock(me.taggedUntil)),
      h('p', {}, 'If an imposter tagged you, you were killed! Lie down now and stay quiet.'),
      h('button', { class: 'danger big', onclick: () => act('answerKill', { wasTagged: true }) }, '🥶 Yes, I was killed'),
      confirmButton('not-tagged', 'No, nobody tagged me', { class: 'big' }, () => act('answerKill', { wasTagged: false })),
      h('p', { class: 'dim' }, 'If you do not answer in time, you are dead.'))];
  }
  if (me.isBody) {
    return [h('div', { class: 'full' },
      killedScene(hatOf(byId(me.id)).color, killedAt),
      h('h1', {}, 'You were killed'),
      h('p', {}, 'An imposter froze you solid.'),
      h('p', {}, 'Lie down right where you are and stay quiet.'),
      h('p', { class: 'dim' }, 'Keep this page open. An alarm will ring when a meeting starts.'))];
  }
  return [
    !me.alive && h('p', { class: 'card center' }, me.role === 'crewmate'
      ? '👻 You are dead. You can still finish your tasks, but no talking!'
      : '👻 You are dead. No talking!'),
    progressCard(),
    h('div', { class: 'card' },
      h('h2', {}, 'Your tasks'),
      me.tasks.map((t) => h('div', { class: 'row' },
        h('div', { class: 'grow' }, taskText(t)),
        t.done ? '✅' : taskButton(t)))),
    me.alive && h('button', { class: 'danger big', onclick: () => { sheet = 'report'; render(); } }, '🧊 Report a dead body'),
    h('button', { onclick: () => { sheet = 'secret'; render(); } }, '🤫 My secret role'),
    me.alive && micCard(),
    playerStatusCard(),
  ];
}

function playerStatusCard() {
  return h('details', { class: 'card', id: 'players', open: document.getElementById('players')?.open ?? false },
    h('summary', {}, 'Players'),
    view.players.map((p) => h('div', { class: 'row' },
      face(p),
      h('span', { class: p.knownDead ? 'grow dead' : 'grow' }, p.name),
      !p.connected && h('span', { class: 'tag bad' }, 'offline'),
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
    h('h1', {}, 'Who was killed?'),
    h('p', { class: 'center dim' }, 'Only report someone you can see lying down. A wrong report locks this for 30 seconds.'),
    cooling > 0 && h('p', { class: 'center' }, 'You can report again in ', h('span', { 'data-until': view.me.reportReadyAt }, clock(view.me.reportReadyAt))),
    view.players.filter((p) => !p.knownDead && p.id !== view.me.id).map((p) =>
      confirmButton(`report-${p.id}`, [face(p), p.name], { class: 'big named', disabled: cooling > 0 }, () => act('report', { playerId: p.id }))),
    closeButton(),
  ];
}

/** The normal way to kill: scan with chirps, then pick someone within 5 seconds. */
function scanControls({ scanning, scanResult }) {
  if (scanning) return h('p', { class: 'card center' }, 'Checking who is close… Keep your phone out.');
  if (scanResult?.until && secondsLeft(scanResult.until) > 0) {
    return [
      h('div', { class: 'timer', 'data-until': scanResult.until }, clock(scanResult.until)),
      scanResult.targets.map((t) =>
        h('button', { class: 'kill big', onclick: () => act('kill', { playerId: t.id }) }, `🧊 Kill ${t.name} (${t.meters.toFixed(1)} m)`)),
    ];
  }
  return [
    scanResult && !scanResult.until && h('p', { class: 'card center' }, {
      silent: 'Your phone could not hear its own chirp. Turn the volume all the way up, turn off Bluetooth, and try again.',
      paused: 'Your phone paused the microphone. Keep the game open on your screen and try again.',
    }[scanResult.problem] ?? `Nobody found within ${view.settings.killRangeM} m. Get closer and try again.`),
    h('button', { class: 'kill big', onclick: () => act('scan') }, '🧊 Kill someone close by'),
  ];
}

/** The backup: pick anybody, and the victim has to confirm it. */
function pickByNameControls({ scanning, targets }) {
  if (scanning) return null;
  if (!pickByName) return h('button', { onclick: () => { pickByName = true; render(); } }, 'Not working? Pick by name');
  return h('div', { class: 'card stack' },
    h('p', { class: 'center' }, 'Tag someone by hand, then tap their name. Their phone asks if it is true.'),
    targets.map((t) => confirmButton(`tag-${t.id}`, t.name, {}, () => { pickByName = false; act('tag', { playerId: t.id }); })));
}

function secretSheet() {
  const { me, imposter } = view;
  if (!imposter) {
    return [
      h('div', { class: 'emoji center' }, '⛄'),
      h('h1', { class: 'crewmate' }, 'Crewmate'),
      h('p', { class: 'center' }, 'You are a friendly snowman.'),
      h('p', { class: 'center' }, 'Finish your tasks and figure out who the imposters are.'),
      closeButton(),
    ];
  }
  const cooling = secondsLeft(imposter.killReadyAt) > 0;
  return [
    h('div', { class: 'emoji center' }, '😈⛄'),
    h('h1', { class: 'imposter' }, 'Imposter'),
    h('p', { class: 'center' }, 'You are an abominable snowman in disguise.'),
    h('p', { class: 'center dim' }, imposter.teammates.length ? `Your fellow imposters: ${imposter.teammates.join(', ')}` : 'You are the only imposter.'),
    imposter.lastKill && h('p', { class: 'card center' }, {
      waiting: `Waiting for ${imposter.lastKill.name} to confirm…`,
      confirmed: `${imposter.lastKill.name} was killed`,
      denied: `${imposter.lastKill.name} says nobody tagged them`,
    }[imposter.lastKill.status]),
    me.alive && [
      cooling
        ? h('p', { class: 'center' }, 'Kill ready in ', h('strong', { 'data-until': imposter.killReadyAt }, clock(imposter.killReadyAt)))
        : [scanControls(imposter), pickByNameControls(imposter)],
    ],
    h('p', { class: 'center dim' }, 'Your task list is fake. Pretend to do it to blend in.'),
    closeButton(),
  ];
}

/** Everyone alive sees this, so it doesn't give away the imposters. */
const imDeadButton = () => view.me.alive
  && confirmButton('im-dead', '👻 I was killed, but my phone missed it', {}, () => act('imDead'));

function meetingScreen() {
  const { meeting, me } = view;
  const others = meeting.deadNames.filter((n) => n !== meeting.bodyName);
  const intro = [
    h('h1', {}, `🧊 ${meeting.bodyName} was killed!`),
    h('p', { class: 'center dim' }, `Found by ${meeting.callerName}`),
    others.length > 0 && h('p', { class: 'center' }, `Also killed: ${others.join(', ')}`),
  ];

  if (meeting.stage === 'gather') {
    return [...intro,
      h('p', { class: 'card center' }, 'Everybody come together. If you were killed, you can get up now.'),
      isHost()
        ? h('button', { class: 'primary big', onclick: () => act('startVoting') }, 'Everyone is here, start voting')
        : h('p', { class: 'center dim' }, `${hostName()} starts the vote when everyone is here`),
      imDeadButton()];
  }

  if (meeting.stage !== 'result') return meeting.stage === 'voting' ? votingBoard() : votesBoard();

  const { outcome } = meeting;
  return [
    outcome.ejectedName
      ? votedOutScene((HATS[outcome.ejectedHat] ?? HATS[0]).color, votedOutAt, `${outcome.ejectedName} was voted out of the hot tub`,
        outcome.wasImposter === null ? '' : `${outcome.ejectedName} was ${outcome.wasImposter ? '' : 'not '}an imposter.`)
      : h('div', { class: 'full' },
        h('h1', {}, 'Nobody was voted out of the hot tub'),
        h('p', { class: 'dim' }, outcome.tied ? 'The vote was tied.' : 'The vote was skipped.')),
    // Comes in after the vote-out scene, so it doesn't spoil it.
    h('div', { class: outcome.ejectedName ? 'stack after-vote' : 'stack', style: `--ago:${Date.now() - votedOutAt}ms` },
      isHost()
        ? h('button', { class: 'primary big', onclick: () => act('resume') }, 'Keep playing')
        : h('p', { class: 'center dim' }, `Waiting for ${hostName()} to continue`)),
  ];
}

// ---------- The voting board ----------

const MEGAPHONE = '<svg viewBox="0 0 48 40"><path d="M4 15h9L38 4v32L13 25H4ZM14 26l4 11h6l-4-9" fill="#c3cedb" stroke="#26364d" stroke-width="3" stroke-linejoin="round"/><path d="M38 14q6 6 0 12" fill="none" stroke="#26364d" stroke-width="3" stroke-linecap="round"/></svg>';
const DEAD_MARK = '<svg viewBox="0 0 40 40"><path d="M7 7l26 26M33 7L7 33" stroke="#d3222c" stroke-width="7" stroke-linecap="round"/></svg>';

// Cracked ice, for whoever died since the last meeting.
const CRACKS = '<svg viewBox="0 0 160 66" preserveAspectRatio="none"><path d="M142 13L122 0M142 13L160 4M142 13L160 34M142 13L136 40L144 66M142 13L104 9L78 0M104 9L92 0M136 40L160 52M136 40L108 58L60 66M108 58L100 66M151 24L138 30M124 11L128 0" fill="none" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/><path d="M142 13l-9-4 3 11 8 5 7-8z" fill="#fff" opacity=".85"/></svg>';

function badge(className, label, html) {
  const el = h('span', { class: `badge ${className}`, role: 'img', ariaLabel: label });
  el.innerHTML = html;
  return el;
}

/** Everyone who can be voted for, then the dead ones. */
const boardPlayers = () => [...view.players].sort((a, b) => a.knownDead - b.knownDead);

/** One player on the board. `extra` goes under their name. */
function boardCard(p, { onPick, extra, showVoted } = {}) {
  // Dead people who died before this meeting only get the red X.
  const justKilled = p.knownDead && view.meeting.deadNames.includes(p.name);
  const inside = [
    justKilled && badge('cracks', 'Cracked ice', CRACKS),
    face(p),
    h('span', { class: 'who' }, p.name, justKilled && h('small', {}, 'Just killed')),
    p.knownDead && badge('killed', 'Dead', DEAD_MARK),
    p.id === view.meeting.callerId && badge('caller', 'Reported the body', MEGAPHONE),
    showVoted && view.meeting.votedIds.includes(p.id) && h('span', { class: 'voted' }, 'I voted'),
  ];
  return h('div', { class: `seat${p.knownDead ? ' gone' : ''}${voteFor === p.id ? ' picked' : ''}` },
    onPick ? h('button', { class: 'pick', ariaLabel: `Pick ${p.name}`, onclick: onPick }, inside) : h('div', { class: 'pick' }, inside),
    extra);
}

/** The green check and red X that show up once you pick someone. */
function confirmVote(target, label, button = '✓ Vote') {
  return h('div', { class: 'confirm' },
    h('button', { class: 'yes', ariaLabel: label, onclick: () => act('vote', { playerId: target }) }, button),
    h('button', { class: 'no', ariaLabel: 'Cancel', onclick: () => { voteFor = null; render(); } }, '✕'));
}

function votingBoard() {
  const { meeting, me } = view;
  const canVote = me.alive && !meeting.myVote;
  const pick = (target) => () => { voteFor = target; render(); };
  return [h('div', { class: 'tablet' },
    h('h1', {}, 'Who Is The Imposter?'),
    h('p', { class: 'center' }, !me.alive ? "Dead players can't vote or talk" : canVote ? 'Tap a name, then confirm your vote' : 'Vote locked in. Waiting for everyone else'),
    h('div', { class: 'seats' }, boardPlayers().map((p) => boardCard(p, {
      showVoted: true,
      onPick: canVote && !p.knownDead && pick(p.id),
      extra: canVote && voteFor === p.id && confirmVote(p.id, `Confirm vote for ${p.name}`),
    }))),
    h('div', { class: 'board-foot' },
      canVote && (voteFor === 'skip'
        ? h('div', { class: 'skipping' }, h('strong', {}, 'Skip?'), confirmVote('skip', 'Confirm skipping your vote', '✓ Skip'))
        : h('button', { class: 'skip', onclick: pick('skip') }, 'Skip vote')),
      h('span', { class: 'ends' }, 'Voting ends in: ', h('b', { 'data-until': meeting.endsAt, 'data-plain': 1 }, plainSeconds(meeting.endsAt))))),
  imDeadButton()];
}

/** How many votes to show by now. The timing matches "vote-in" in style.css. */
const votesDue = () => Math.max(0, Math.floor((Date.now() - votesShownAt - 800) / 350) + 1);
let votesDrawn = 0;

/** Everyone sees who voted for whom, one thumb at a time. */
function votesBoard() {
  const { votes, endsAt } = view.meeting;
  const voted = view.players.filter((p) => votes[p.id]);
  votesDrawn = votesDue();
  const thumbsFor = (target) => {
    // Later votes aren't on the page yet: an empty space would give them away.
    const voters = voted.slice(0, votesDrawn).filter((p) => votes[p.id] === target);
    return voters.length > 0 && h('div', { class: 'thumbs' }, voters.map((p) => {
      const el = thumb(p);
      el.style.setProperty('--nth', voted.indexOf(p));
      return el;
    }));
  };
  return [h('div', { class: 'tablet' },
    h('h1', {}, 'Voting Results'),
    h('div', { class: 'stack', style: `--ago:${Date.now() - votesShownAt}ms` },
      h('div', { class: 'seats' }, boardPlayers().map((p) => boardCard(p, { extra: thumbsFor(p.id) }))),
      h('div', { class: 'seat skipped' }, h('strong', {}, 'Skipped voting'), thumbsFor('skip')),
      voted.length === 0 && h('p', { class: 'center' }, 'Nobody voted')),
    h('div', { class: 'board-foot' },
      h('span', { class: 'ends' }, 'Proceeding in: ', h('b', { 'data-until': endsAt, 'data-plain': 1 }, plainSeconds(endsAt)))))];
}

function endedScreen() {
  const won = view.result.winner === (view.me.role === 'imposter' ? 'imposters' : 'crewmates');
  return [
    h('div', { class: 'full' },
      h('div', { class: 'emoji' }, won ? '🏆' : '⛄'),
      h('h1', { class: view.result.winner === 'imposters' ? 'imposter' : 'crewmate' },
        view.result.winner === 'imposters' ? 'Imposters win' : 'Crewmates win'),
      h('p', {}, view.result.reason)),
    h('div', { class: 'card' },
      view.players.map((p) => h('div', { class: 'row' },
        face(p),
        h('span', { class: p.knownDead ? 'grow dead' : 'grow' }, p.name),
        h('span', { class: p.role }, p.role === 'imposter' ? 'Imposter' : 'Crewmate')))),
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
let redrawing = false; // replacing a focused input makes it report a blur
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
  redrawing = true;
  app.replaceChildren(...screen.flat(Infinity).filter(Boolean));
  redrawing = false;
  document.body.classList.toggle('is-board', ['voting', 'votes'].includes(view?.meeting?.stage));
  document.body.classList.toggle('is-body', Boolean(view?.phase === 'playing' && view.me.isBody));

  const sheetEl = document.querySelector('.sheet');
  if (sheetEl) sheetEl.scrollTop = scroll;
  if (active?.startsWith('draft-')) {
    const input = document.getElementById(active);
    input?.focus();
    input?.setSelectionRange(caret, caret);
  }
}

let lastCount = null; // the last countdown number that beeped
setInterval(() => {
  let finished = false;
  for (const el of document.querySelectorAll('[data-until]')) {
    const text = (el.dataset.plain ? plainSeconds : clock)(Number(el.dataset.until));
    if (el.textContent !== text) {
      el.textContent = text;
      finished ||= text === '0:00' || text === '0s';
    }
  }
  const meeting = view?.meeting;
  if (meeting?.stage === 'votes' && votesDue() > votesDrawn && votesDrawn < Object.keys(meeting.votes).length) finished = true;
  const count = document.querySelector('[data-count]');
  if (count) {
    const left = String(secondsLeft(Number(count.dataset.count)));
    if (left !== lastCount) device.countdownBeep(left === '0');
    if (left === '0') finished = true;
    else if (left !== count.textContent) {
      const next = count.cloneNode(); // a new element, so it pops in again
      next.textContent = left;
      count.replaceWith(next);
    }
    lastCount = left;
  }
  if (finished) render(); // turns cooled-down buttons back on, and shows the next vote
}, 100);

// Falling snow. It lives outside #app, so redrawing never restarts it.
const random = (min, max) => min + Math.random() * (max - min);
document.getElementById('snow').append(...Array.from({ length: 28 }, () => {
  const size = random(3, 8);
  const seconds = random(9, 20);
  return h('i', {
    style: `left:${random(0, 100)}%;width:${size}px;height:${size}px;opacity:${random(0.25, 0.8)};`
      + `--drift:${random(-60, 60)}px;animation-duration:${seconds}s;animation-delay:${-random(0, seconds)}s`,
  });
}));

render();
