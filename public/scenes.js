// The animated scenes: getting killed, and getting voted out.
// The movement is all in style.css, under "Getting killed" and "Getting voted out".
//
// The game redraws the screen often, which would restart an animation. So each
// scene is told when it began, and the CSS carries on from there.

const SNOWMAN = `
<g stroke="#5b4030" stroke-width="6" stroke-linecap="round" fill="none">
  <path d="M116 184L72 158M84 165L78 146M84 165L66 170"/><path d="M184 184L228 206M216 200L222 218M216 200L232 194"/>
</g>
<g fill="#fff" stroke="#8dbbdc" stroke-width="3">
  <circle cx="150" cy="258" r="50"/><circle cx="150" cy="188" r="38"/><circle cx="150" cy="130" r="29"/>
</g>
<path d="M110 288a50 50 0 0 0 88-15q-38 32-88 15ZM122 214a38 38 0 0 0 64-14q-28 25-64 14Z" fill="#cfe5f5"/>
<g fill="#26364d"><circle cx="150" cy="178" r="4"/><circle cx="150" cy="194" r="4"/><circle cx="150" cy="210" r="4"/></g>
<path d="M118 108h64v7h-64zM129 72h42v37h-42z" style="fill:var(--hat)" stroke="#8dbbdc" stroke-width="3" stroke-linejoin="round"/>
<path d="M150 132l25 5-25 5Z" fill="#f28a2e"/>`;
const EYES = '<g fill="#26364d"><circle cx="140" cy="125" r="4"/><circle cx="160" cy="125" r="4"/></g>';

const KILLED = `
<svg viewBox="0 -140 300 460" role="img" aria-label="Your snowman has frozen solid, and its ghost is floating away">
  <ellipse cx="150" cy="308" rx="112" ry="11" fill="#5f9cc4" opacity=".45"/>
  <g class="snowman">
    ${SNOWMAN}
    <g class="eyes-open" fill="#26364d"><circle cx="140" cy="125" r="4"/><circle cx="160" cy="125" r="4"/></g>
    <g class="eyes-shut" stroke="#26364d" stroke-width="3" stroke-linecap="round"><path d="M136 121l8 8M144 121l-8 8M156 121l8 8M164 121l-8 8"/></g>
    <g class="ice">
      <path d="M112 100Q150 52 188 100L196 160 212 200 214 306H86L88 200 104 160Z" fill="#7fd0f5" fill-opacity=".5" stroke="#e9f9ff" stroke-width="4" stroke-linejoin="round"/>
      <path d="M104 206l12-40M112 276l8-46M196 238l-9 40" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".85"/>
      <path d="M182 118l-13 17 9 13-15 20M100 246l18 11-5 17" fill="none" stroke="#3a8fbd" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="M92 306l7-20 8 20ZM190 306l8-24 9 24Z" fill="#e9f9ff"/>
    </g>
  </g>
  <g class="ghost"><g class="ghost-float">
    <ellipse cx="150" cy="-118" rx="25" ry="7" fill="none" stroke="#f0b429" stroke-width="5"/>
    <path d="M106 6V-52Q106-102 150-102T194-52V6Q183 22 172 6 161-10 150 6 139 22 128 6 117-10 106 6Z" fill="#fff" fill-opacity=".93" stroke="#3f7fb0" stroke-width="4" stroke-linejoin="round"/>
    <path d="M107-34Q84-42 80-60M193-34Q216-42 220-60" fill="none" stroke="#3f7fb0" stroke-width="13" stroke-linecap="round"/>
    <path d="M107-34Q84-42 80-60M193-34Q216-42 220-60" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round"/>
    <g fill="#26364d"><ellipse cx="135" cy="-62" rx="6" ry="9"/><ellipse cx="165" cy="-62" rx="6" ry="9"/><ellipse cx="150" cy="-30" rx="8" ry="11"/></g>
    <path d="M150-52l20 5-20 5Z" fill="#f28a2e"/>
    <g fill="#ffb3c1"><circle cx="122" cy="-45" r="6"/><circle cx="178" cy="-45" r="6"/></g>
  </g></g>
</svg>`;

function scene(className, hatColor, startedAt, html) {
  const el = document.createElement('div');
  el.className = className;
  el.style.setProperty('--ago', `${Date.now() - startedAt}ms`);
  el.style.setProperty('--hat', hatColor);
  el.innerHTML = html;
  return el;
}

/** Your snowman freezes, and its ghost floats out. */
export const killedScene = (hatColor, startedAt) => scene('killed-scene', hatColor, startedAt, KILLED);

/** A snowman tumbles across the screen, and the text appears behind it. */
export function votedOutScene(hatColor, startedAt, text, reveal) {
  const el = scene('voted-scene', hatColor, startedAt, `
    <h1></h1><p></p>
    <div class="flight"><svg viewBox="60 60 180 256" aria-hidden="true">${SNOWMAN}${EYES}</svg></div>`);
  el.querySelector('h1').textContent = text; // names are typed by players, so never as HTML
  el.querySelector('p').textContent = reveal;
  return el;
}
