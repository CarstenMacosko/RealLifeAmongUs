// Every player is a snowman with their own hat color. The server gives each
// player a number (p.hat), and this list says which color that is.
// There have to be at least MAX_PLAYERS of them (see game.js).
export const HATS = [
  ['Red', '#e0333c'], ['Blue', '#2b5fe0'], ['Green', '#178a3c'], ['Pink', '#f06bc0'], ['Orange', '#f28a1c'],
  ['Yellow', '#f7e14a'], ['Black', '#2b2f38'], ['White', '#f8fbff'], ['Purple', '#7436c9'], ['Brown', '#7a4a22'],
  ['Cyan', '#3fe0e6'], ['Lime', '#6fe83a'], ['Maroon', '#7b1733'], ['Light pink', '#ffc9de'], ['Tan', '#c9a878'],
  ['Gray', '#8791a0'], ['Coral', '#ff8a7a'], ['Teal', '#12807f'], ['Navy', '#1c2a6b'], ['Lavender', '#b9a3f5'],
].map(([name, color]) => ({ name, color }));

export const hatOf = (player) => HATS[player?.hat] ?? HATS[0];

/** Dark letters on light colors, and white letters on dark ones. */
function inkOn(color) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return r * 0.3 + g * 0.59 + b * 0.11 > 140 ? '#14202f' : '#fff';
}

function picture(className, label, html) {
  const el = document.createElement('span');
  el.className = className;
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', label);
  el.innerHTML = html;
  return el;
}

/** The player's snowman, from the shoulders up. */
export function face(player) {
  const hat = hatOf(player);
  return picture('face', `${hat.name} hat`, `
    <svg viewBox="104 64 92 100">
      <path d="M106 170a44 34 0 0 1 88 0Z" fill="#fff" stroke="#26364d" stroke-width="4"/>
      <circle cx="150" cy="130" r="29" fill="#fff" stroke="#26364d" stroke-width="4"/>
      <path d="M116 107h68v9h-68zM128 70h44v38h-44z" fill="${hat.color}" stroke="#26364d" stroke-width="4" stroke-linejoin="round"/>
      <g fill="#26364d"><circle cx="140" cy="127" r="4"/><circle cx="160" cy="127" r="4"/></g>
      <path d="M150 133l22 5-22 5Z" fill="#f28a2e" stroke="#26364d" stroke-width="2" stroke-linejoin="round"/>
    </svg>`);
}

/** One vote: a thumbs up in the voter's color, with their initial. */
export function thumb(player) {
  const { color } = hatOf(player);
  const el = picture('thumb', player.name, `
    <svg viewBox="0 0 40 40">
      <path d="M4 18h7v18H4zM11 19L18 5q6-1 5 6l-1 6h11q4 1 3 5l-3 11q-1 3-4 3H15l-4-2Z" fill="${color}" stroke="#14202f" stroke-width="2.5" stroke-linejoin="round"/>
      <text x="22.5" y="32" text-anchor="middle" font-size="14" font-weight="800" fill="${inkOn(color)}"></text>
    </svg>`);
  el.querySelector('text').textContent = [...player.name][0].toUpperCase(); // typed by a player, so never as HTML
  return el;
}
