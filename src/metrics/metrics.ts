import { Injectable } from '@nestjs/common';
import {
  Counter,
  collectDefaultMetrics,
  Gauge,
  Histogram,
  Registry,
} from '@prometheus-io/client';

import { BET_EVENT_TYPES } from '../tournament/bet-events.js';

const OUTCOMES = ['processed', 'retried', 'parked'] as const;
export type EventOutcome = (typeof OUTCOMES)[number];

const TYPES: readonly string[] = [...BET_EVENT_TYPES, 'unknown'];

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

  private readonly driftedPlayers = new Gauge({
    name: 'tournament_drifted_players',
    help: 'Players whose total differed from the ledger at the last reconciliation',
    registers: [this.registry],
  });

  constructor() {
    collectDefaultMetrics({ register: this.registry });
    // Prometheus sees an increase only in a series that already exists, so start them all at zero.
    for (const type of TYPES)
      for (const outcome of OUTCOMES) this.events.inc({ type, outcome }, 0);
  }

  setDriftedPlayers(count: number): void {
    this.driftedPlayers.set(count);
  }

  recordEvent(eventType: string, outcome: EventOutcome, seconds: number): void {
    // The type of a wrong event is arbitrary text, which must not create series.
    const type = TYPES.includes(eventType) ? eventType : 'unknown';
    this.events.inc({ type, outcome });
    this.duration.observe({ type }, seconds);
  }
}
