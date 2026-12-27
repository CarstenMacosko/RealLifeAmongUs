// The fishing minigame: cast, wait for the bobber to go under, tap fast.
// It lives in its own layer on top of the page, so when the game redraws the
// screen behind it, the fishing isn't interrupted.
const BITE_MS = 1100; // how long you have to tap once a fish bites
const CATCHES = ['a rainbow trout', 'a largemouth bass', 'a very grumpy catfish', 'a tiny sunfish', 'a huge pike', 'a confused salmon'];

const SCENE = `
<svg viewBox="0 -160 360 720" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs>
    <linearGradient id="lake" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#3f8fc4"/><stop offset="1" stop-color="#0b2b50"/></linearGradient>
    <linearGradient id="dusk" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#1b2f5e"/><stop offset="1" stop-color="#f0a884"/></linearGradient>
  </defs>
  <rect x="-200" y="-160" width="760" height="360" fill="url(#dusk)"/>
  <circle cx="285" cy="150" r="30" fill="#ffe2a8"/>
  <path d="M-200 200V150Q-90 110 0 160Q50 120 110 155T230 150T360 165T560 150V200Z" fill="#2b3f66"/>
  <rect x="-200" y="195" width="760" height="365" fill="url(#lake)"/>
  <path class="waves" d="M-40 225q20-9 40 0t40 0t40 0t40 0t40 0t40 0t40 0t40 0t40 0t40 0t40 0M-40 330q20-9 40 0t40 0t40 0t40 0t40 0t40 0t40 0t40 0t40 0t40 0t40 0" fill="none" stroke="#fff" stroke-opacity=".3" stroke-width="3"/>
  <g class="shadow"><path d="M0 0q24-19 52-3l17-11v28L52 3Q24 19 0 0Z" fill="#061c38" opacity=".6"/></g>
  <path d="M-200 262H86V276H-200Z" fill="#8a5a34"/><path d="M14 276h9v110h-9zM62 276h9v110h-9z" fill="#5f3c20"/>
  <path d="M20 262L128 118" stroke="#e9c48b" stroke-width="6" stroke-linecap="round"/>
  <path class="line" d="M128 118Q190 150 205 262" fill="none" stroke="#fff" stroke-width="1.5"/>
  <g class="bobber">
    <circle cx="205" cy="270" r="13" fill="#fff"/><path d="M192 270a13 13 0 0 1 26 0Z" fill="#e8413c"/><path d="M205 257v-9" stroke="#222" stroke-width="3"/>
  </g>
  <g class="ripples" fill="none" stroke="#fff" stroke-width="3"><ellipse cx="205" cy="280" rx="24" ry="8"/><ellipse cx="205" cy="280" rx="42" ry="14"/></g>
  <text class="alert" x="205" y="236" text-anchor="middle" font-size="64" font-weight="900" fill="#ffe08a" stroke="#3a0508" stroke-width="3">!</text>
  <g class="fish"><g transform="translate(205 180) rotate(-28)">
    <path d="M-62 0Q-22-44 36-8L72-34V34L36 8Q-22 44-62 0Z" fill="#ffb648" stroke="#a85a10" stroke-width="4" stroke-linejoin="round"/>
    <path d="M-8-20q16 20 0 40M12-14q12 14 0 28" fill="none" stroke="#a85a10" stroke-width="4" stroke-linecap="round"/>
    <circle cx="-34" cy="-6" r="7" fill="#fff"/><circle cx="-36" cy="-6" r="3.5" fill="#111"/>
  </g></g>
</svg>`;

let close = null;

/** Shut the minigame, for example because a meeting started. */
export const closeFishing = () => close?.();

/** Open the minigame. onCatch() saves the task, and returns true if that worked. */
export function openFishing(onCatch) {
  closeFishing();
  const layer = document.createElement('div');
  layer.className = 'fishing';
  layer.innerHTML = `
    <button class="lake" type="button">${SCENE}<span class="say" role="status"></span></button>
    <button class="big leave" type="button">Stop fishing</button>`;
  const say = layer.querySelector('.say');
  let state;
  let timer;

  function go(next, text) {
    clearTimeout(timer);
    state = next;
    layer.dataset.state = next;
    say.textContent = text;
  }
  const later = (ms, fn) => { timer = setTimeout(fn, ms); };

  function cast() {
    go('waiting', 'Wait for it…');
    later(1500 + Math.random() * 3000, () => {
      go('bite', 'TAP NOW!');
      navigator.vibrate?.(150);
      later(BITE_MS, () => go('missed', 'It got away! Tap to cast again'));
    });
  }

  async function land() {
    const fish = CATCHES[Math.floor(Math.random() * CATCHES.length)];
    go('caught', `You caught ${fish}!`);
    const saved = await onCatch();
    if (state !== 'caught') return;
    if (saved) later(2000, closeFishing);
    else go('unsaved', 'Got it, but the signal dropped. Tap to try again');
  }

  // pointerdown is quicker than click, and every moment counts here.
  function tap() {
    if (state === 'waiting') go('missed', 'Too soon! You scared it off. Tap to cast again');
    else if (state === 'bite' || state === 'unsaved') land();
    else if (state !== 'caught') cast();
  }
  const lake = layer.querySelector('.lake');
  lake.addEventListener('pointerdown', tap);
  lake.addEventListener('keydown', (e) => {
    if (e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    tap();
  });
  layer.querySelector('.leave').addEventListener('click', closeFishing);

  close = () => {
    clearTimeout(timer);
    state = 'closed';
    layer.remove();
    close = null;
  };
  go('ready', 'Tap the water to cast');
  document.body.append(layer);
  lake.focus({ preventScroll: true });
}
