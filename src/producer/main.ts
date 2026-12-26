import { parseArgs } from 'node:util';
import { connect } from 'amqplib';
import { BETS_EXCHANGE } from '../tournament/topology.js';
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

const connection = await connect(url);
const channel = await connection.createConfirmChannel();
await channel.assertExchange(BETS_EXCHANGE, 'topic', { durable: true });

// `mandatory` makes the broker return events that no queue is bound for instead of dropping them.
let unrouted = 0;
channel.on('return', () => unrouted++);
for (const { type, payload } of events)
  channel.publish(BETS_EXCHANGE, type, Buffer.from(payload), {
    persistent: true,
    mandatory: true,
    contentType: 'application/json',
  });
await channel.waitForConfirms();
await connection.close();

if (unrouted > 0) {
  console.error(
    `${unrouted} events had no queue to go to. Start the service first, it declares the queues.`,
  );
  process.exit(1);
}
console.log(`Published ${events.length} events.`);
if (positionals[0] === 'scenario') console.log(scenario.expectation);
