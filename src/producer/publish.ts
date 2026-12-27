import { connect } from 'amqplib';
import { BETS_EXCHANGE, BETS_EXCHANGE_CONFIG } from '../tournament/topology.js';
import type { OutgoingEvent } from './event.js';

/** Resolves once the broker has confirmed every event, and fails if any had no queue to go to. */
export async function publishAll(
  url: string,
  events: OutgoingEvent[],
): Promise<void> {
  const connection = await connect(url);
  const channel = await connection.createConfirmChannel();
  const { name, type, options } = BETS_EXCHANGE_CONFIG;
  await channel.assertExchange(name, type, options);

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

  if (unrouted > 0)
    throw new Error(
      `${unrouted} events had no queue to go to. Start the service first, it declares the queues.`,
    );
}
