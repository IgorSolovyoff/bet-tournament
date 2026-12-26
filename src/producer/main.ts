import { parseArgs } from 'node:util';
import { publishAll } from './publish.js';
import { randomEvents } from './random.js';
import { scenario } from './scenario.js';

const USAGE = `Usage:
  npm run produce -- scenario                            fixed events with a known result
  npm run produce -- random [--count 1000] [--players 50]  a random stream with duplicates and rollbacks`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    count: { type: 'string', default: '1000' },
    players: { type: 'string', default: '50' },
  },
});

const positive = (value: string) => {
  const number = Number(value);
  if (Number.isInteger(number) && number > 0) return number;
  console.error(`Expected a positive integer, got "${value}"`);
  process.exit(1);
};

const events =
  positionals[0] === 'scenario'
    ? scenario.events
    : positionals[0] === 'random'
      ? randomEvents(positive(values.count), positive(values.players))
      : undefined;
const url = process.env.RABBITMQ_URL;
if (!events || !url) {
  console.error(events ? 'RABBITMQ_URL is not set' : USAGE);
  process.exit(1);
}

try {
  await publishAll(url, events);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
console.log(`Published ${events.length} events.`);
if (positionals[0] === 'scenario') console.log(scenario.expectation);
