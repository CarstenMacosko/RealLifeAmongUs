// Fills a lobby with fake players so you can test by yourself.
// Usage: npm run bots -- CODE [how many] [server address]
import { Connection } from '../public/connection.js';

const [code, count = '4', url = 'http://localhost:3000'] = process.argv.slice(2);
if (!code) {
  console.error('Usage: npm run bots -- CODE [how many] [server address]');
  process.exit(1);
}
const pick = (list) => list[Math.floor(Math.random() * list.length)];

for (let i = 1; i <= Number(count); i++) {
  let view = null;
  const connection = new Connection(url, {
    state: (message) => { view = message.view; },
    removed: () => { view = null; },
  });
  connection.join(code, `Bot ${i}`).then((reply) => console.log(`Bot ${i}:`, reply.ok ? 'joined' : reply.error));

  // Every few seconds: do a task, answer a kill, or vote. Bots never kill or report.
  setInterval(() => {
    const act = (type, data) => connection.send('act', { type, ...data });
    if (view?.me.taggedUntil) act('answerKill', { wasTagged: true });
    else if (view?.phase === 'playing' && !view.me.isBody && Math.random() < 0.15) {
      const task = view.me.tasks.find((t) => !t.done);
      if (task) act('completeTask', { taskId: task.id });
    }
    if (view?.meeting?.stage === 'voting' && view.me.alive && !view.meeting.myVote) {
      act('vote', { playerId: pick(['skip', ...view.players.filter((p) => !p.knownDead).map((p) => p.id)]) });
    }
  }, 2000 + Math.random() * 2000);
}
