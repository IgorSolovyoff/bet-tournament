// Measures a running service: how fast it drains a burst of events, then how fast it serves the leaderboard.
// Run `npm run build` first. Adds random bets to the database, so do not point it at real data.
import { parseArgs } from 'node:util';
import autocannon from 'autocannon';
import { randomEvents } from '../dist/producer/random.js';
import { publishAll } from '../dist/producer/publish.js';

const { values } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://localhost:3000' },
    bets: { type: 'string', default: '50000' },
    players: { type: 'string', default: '10000' },
    seconds: { type: 'string', default: '10' },
    connections: { type: 'string', default: '50' },
  },
});

async function handledEvents() {
  const metrics = await (await fetch(`${values.url}/metrics`)).text();
  return [...metrics.matchAll(/^bet_events_total\{.*\} (\d+)$/gm)].reduce(
    (sum, [, count]) => sum + Number(count),
    0,
  );
}

const events = randomEvents(Number(values.bets), Number(values.players));
const before = await handledEvents();
const startedAt = performance.now();
await publishAll(process.env.RABBITMQ_URL, events);
const publishedIn = (performance.now() - startedAt) / 1000;
while ((await handledEvents()) - before < events.length)
  await new Promise((resolve) => setTimeout(resolve, 100));
const drainedIn = (performance.now() - startedAt) / 1000;
console.log(
  `Events: ${events.length} published in ${publishedIn.toFixed(1)} s, all handled after ${drainedIn.toFixed(1)} s, ` +
    `${Math.round(events.length / drainedIn)} events/s`,
);

const http = await autocannon({
  url: `${values.url}/leaderboard`,
  headers: { 'X-Player-Id': 'player-1' },
  connections: Number(values.connections),
  duration: Number(values.seconds),
});
console.log(
  `GET /leaderboard: ${Math.round(http.requests.average)} requests/s with ${values.connections} connections, ` +
    `latency p50 ${http.latency.p50} ms, p99 ${http.latency.p99} ms, ${http.non2xx + http.errors} failed`,
);
