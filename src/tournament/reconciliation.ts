import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config.js';
import { Metrics } from '../metrics/metrics.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * Compares the totals with the ledger at startup and then periodically. It only reports: a
 * difference means a bug or a manual edit, and overwriting the total would hide the evidence.
 */
@Injectable()
export class Reconciliation
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger(Reconciliation.name);
  private timer?: NodeJS.Timeout;
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: Metrics,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    void this.run();
  }

  beforeApplicationShutdown(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  /** The next run is scheduled after this one ends, so that slow ones never overlap. */
  private async run(): Promise<void> {
    try {
      await this.check();
    } catch (error) {
      this.logger.error(`Reconciliation failed: ${String(error)}`);
    }
    if (this.stopped) return;
    this.timer = setTimeout(
      () => void this.run(),
      this.config.reconcileIntervalMs,
    );
  }

  private async check(): Promise<void> {
    // One statement reads one snapshot, so events being processed cannot look like a difference.
    const [drift] = await this.prisma.$queryRaw<
      [{ players: number; examples: string[] | null }]
    >`
      SELECT count(*)::int AS players, (array_agg(player_id))[1:10] AS examples
      FROM (
        SELECT player_id, sum(points) AS points, max(settled_at) AS last_scored_at
        FROM bets
        WHERE rolled_back_at IS NULL AND points > 0
        GROUP BY player_id
      ) ledger
      FULL JOIN player_scores total USING (player_id)
      WHERE COALESCE(ledger.points, 0) <> COALESCE(total.points, 0)
         OR ledger.last_scored_at IS DISTINCT FROM total.last_scored_at`;
    this.metrics.setDriftedPlayers(drift.players);
    if (drift.players > 0)
      this.logger.error(
        `The totals of ${drift.players} player(s) differ from the ledger, for example ${drift.examples?.join(', ')}`,
      );
  }
}
