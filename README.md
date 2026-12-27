# 🚀 Real Life Among Us

Among Us, but you run around for real. Everyone joins from their phone's browser, so there is no app to install.

## How to play

1. One person creates a game. Everyone else scans the QR code or types the 4-letter code.
2. The host picks the settings, edits the task list, and starts the game (4 to 20 players).
3. Tap **My secret role** to see if you are a crewmate or an imposter. Hide your screen!
4. **Crewmates** do their real-life tasks and mark them done.
5. **Imposters** get close to someone, open **My secret role**, and tap their name. Then the kill cooldown starts.
6. If you are killed, your phone tells you. Lie down where you are and stay quiet.
7. Anyone alive who finds a body taps **Report a body**. Everyone meets up, talks, and votes.

Crewmates win by finishing every task or voting out all the imposters. Imposters win when there are as many of them as crewmates. Ghosts can finish their tasks once their body has been found.

## Two ways to kill

| Mode | How it works | Best for |
| --- | --- | --- |
| **GPS range** | The server only allows a kill if the two phones are close enough | Big outdoor areas |
| **Tag by hand** | The imposter touches the victim, then taps their name (honor system) | Indoors |

Phone GPS is often off by 5 to 10 meters outside and much more inside. It also can't tell which floor or room you are in. Try it where you plan to play, and change the kill range if you need to.

## Run it

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:3000. The server restarts when you change server code. Refresh the page to see changes to the phone screens.

### Play on phones

Phones only share GPS with `https://` pages, so use a tunnel. Install [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) (`brew install cloudflared` on a Mac), keep the game running, and in a second terminal run:

```bash
npm run share
```

Open the `https://….trycloudflare.com` link it prints **on the host's phone or computer**, create the game there, and let everyone scan the QR code. The computer has to stay awake and online. Anyone with the link can open the site, so stop the tunnel when you are done.

Games are kept in memory, so restarting the server ends every game.

### Test by yourself

- Add `?dev` to the address (http://localhost:3000/?dev) and each tab can be a different player.
- Fill a lobby with fake players: `npm run bots -- CODE 5`. Use "Tag by hand" mode, because bots have no GPS.
- Check the rules: `npm test`

## Where things are

| File | What it does |
| --- | --- |
| `src/tasks.js` | The default task list. **Start here!** |
| `src/game.js` | All the rules: roles, kills, reports, voting, winning |
| `src/server.js` | Connects phones to games |
| `src/geo.js` | Distance between two phones |
| `public/app.js` | The phone screens |
| `public/device.js` | GPS, alarm sound, vibration, keeping the screen on |
| `public/style.css` | Colors and layout |
| `test/` | Tests |

**To add a new action** (like sabotage): write a method on `Room` in `src/game.js`, list it in `ACTIONS` in `src/server.js`, then add a button that calls `act('yourAction')` in `public/app.js`.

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
- QR codes at task stations, so you have to really be there
- Special roles like sheriff or doctor
- Player colors
- Hosting it online so no computer has to stay on
