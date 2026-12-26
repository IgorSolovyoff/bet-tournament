import { Injectable } from '@nestjs/common';
import {
  collectDefaultMetrics,
  Counter,
  Histogram,
  Registry,
} from '@prometheus-io/client';

export type EventOutcome = 'processed' | 'retried' | 'parked';

/** Queue depths are not here: RabbitMQ exports them itself on port 15692. */
@Injectable()
export class Metrics {
  readonly registry = new Registry();

  private readonly events = new Counter({
    name: 'bet_events_total',
    help: 'Handled deliveries of bet events. A retried event counts once per attempt.',
    labelNames: ['type', 'outcome'],
    registers: [this.registry],
  });

  private readonly duration = new Histogram({
    name: 'bet_event_duration_seconds',
    help: 'Time to handle one delivery of a bet event',
    labelNames: ['type'],
    buckets: [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 5],
    registers: [this.registry],
  });

  constructor() {
    collectDefaultMetrics({ register: this.registry });
  }

  recordEvent(type: string, outcome: EventOutcome, seconds: number): void {
    this.events.inc({ type, outcome });
    this.duration.observe({ type }, seconds);
  }
}
