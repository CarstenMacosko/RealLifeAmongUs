# ❄️ Snow One Is Safe

A real-life hidden-role game for a group, like Among Us in the snow. Everyone is a snowman, but the imposters are secretly abominable snowmen, and they are killing the crewmates one by one. Everyone joins from their phone's browser, so there is no app to install. You don't need real snow.

**Play here: https://real-life-among-us.carstenmacosko.workers.dev**

## How to play

1. One person creates a game. Everyone else scans the QR code or types the 4-letter code. Allow the microphone, turn the volume **all the way up**, and disconnect Bluetooth.
2. The host picks the settings, edits the task list, and starts the game (4 to 20 players). Every phone counts down from 5.
3. Tap **My secret role** to see if you are a crewmate or an imposter. Hide your screen!
4. **Crewmates** go to the 📍 spot shown for each task, do it for real, and mark it done. Nobody checks, so play fair! **Go fishing** is a minigame on your phone: cast, wait, and tap fast when a fish bites.
5. **Imposters** get within 3 meters of someone, open **My secret role**, and tap **Kill someone close by**. After about 4 seconds of chirps, they see who is in range and have 5 seconds to pick someone. Then the kill cooldown starts. Imposters also see a fake task list with locations, so they can pretend. It never moves the progress bar.
6. If your phone says you were killed, lie down right away and stay quiet.
7. If you find a body, tap **Report a dead body**. Everyone meets up, talks, and votes on who to throw out of the hot tub. This is the only way to start a meeting.

Crewmates win by finishing every task or voting out all the imposters. Imposters win when there are as many of them as crewmates. Dead crewmates can still finish their tasks once their body has been found.

## How kills are checked

When an imposter starts a kill, everyone's phone makes a few chirps too high for most people to hear. The time the sound takes shows how far away each phone is. The victim only finds out once they are killed. If the imposter takes longer than 5 seconds to pick, they have to scan again, but there is no cooldown for that.

The host can change the kill range, and switch the chirp sound to **Near-silent**, which phones hear better but some people can hear too. Recordings are checked on your phone and never sent or saved. Keep the game open on your screen, or your phone can't chirp.

### If the chirps don't work

The imposter taps **Not working? Pick by name**, tags someone by hand, and picks any player. That player's phone asks **"Were you just tagged?"** It never says who did it.

- **Yes:** they were killed.
- **No:** the kill is cancelled, but the imposter still has to wait for the cooldown.
- **No answer in 20 seconds, or a meeting starts first:** they were killed.

iPhones can't vibrate from a website, so don't wait for your phone to tell you. If you get tagged, lie down!

## Work on it

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:3000. This runs a private copy on your computer, so you can't break the real game. Changes to the server restart it. Refresh the page to see changes to the phone screens.

To try your copy on real phones, install [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/), keep the game running, and run `npm run share` in a second terminal. Open the link it prints and create the game there.

### Put changes online

```bash
npm test
npm run deploy
```

This updates the real site, so don't do it in the middle of a game. It works from a computer logged in to the Cloudflare account that owns the site (`npx wrangler login`).

The game runs on [Cloudflare Workers](https://developers.cloudflare.com/workers/). Each game is its own [Durable Object](https://developers.cloudflare.com/durable-objects/), which saves the game so a restart doesn't end it. Empty games are deleted after about 30 minutes.

### Private locations

The code is public, so locations with people's names in them live in a Cloudflare secret called `PRIVATE_LOCATIONS`. It replaces the location of any task with the same name:

```json
{ "Count screwdrivers": "Somebody's workbench" }
```

Set it with `npx wrangler secret put PRIVATE_LOCATIONS`. For your own computer, put it in a file called `.dev.vars`, which git ignores.

### Test by yourself

- Add `?dev` to the address (http://localhost:3000/?dev) and each tab can be a different player.
- Fill a lobby with fake players: `npm run bots -- CODE 5`. Bots have no microphone, so pick them by name. They always admit it.
- Check the rules: `npm test`

## Where things are

| File | What it does |
| --- | --- |
| `src/tasks.js` | The default tasks and where they are. **Start here!** |
| `src/game.js` | All the rules: roles, kills, reports, voting, winning |
| `src/ranging.js` | Plans the chirps, and turns what phones heard into distances |
| `src/game-server.js` | Connects phones to one game, and saves it |
| `src/worker.js` | The front door: QR codes, and finding the right game |
| `public/app.js` | The phone screens |
| `public/fishing.js` | The fishing minigame |
| `public/hats.js` | Hat colors, and drawing each player's snowman and vote |
| `public/scenes.js` | The animations for being killed and being voted out |
| `public/meeting.mp3` | Plays when a body is reported |
| `public/connection.js` | Talks to the server, reconnects when signal drops |
| `public/chirps.js` | Chirps and listens during a scan |
| `public/dsp.js` | Makes chirps and finds them in a recording |
| `public/audio.js`, `public/recorder.js` | Speaker and microphone |
| `public/device.js` | Alarm sound, vibration, keeping the screen on |
| `public/style.css` | Colors and layout |
| `test/` | Tests |

**To add a new action** (like sabotage): write a method on `Room` in `src/game.js`, list it in `ACTIONS` in `src/game-server.js`, then add a button that calls `act('yourAction')` in `public/app.js`.

**Keep secrets secret:** phones only get what `viewFor()` in `src/game.js` returns. If you add something hidden, don't put it in there for everyone.

## Working together

```bash
git pull
git switch -c my-new-feature
# make changes, then run npm test
git add .
git commit -m "Describe what you changed"
git push -u origin my-new-feature
```

Then open a pull request on GitHub so the other person can look before it is merged.

## Ideas for later

- Sabotages (lights out, reactor meltdown)
- Special roles like sheriff or doctor
- Player colors
