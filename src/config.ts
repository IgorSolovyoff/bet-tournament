import { readFileSync } from 'node:fs';
import type { Decimal } from 'decimal.js';
import { z } from 'zod';
import { decimalSchema } from './decimal.schema.js';

export const APP_CONFIG = Symbol('APP_CONFIG');

export interface AppConfig {
  port: number;
  databaseUrl: string;
  rabbitmqUrl: string;
  /** USD value of one unit of each supported currency. */
  usdRates: ReadonlyMap<string, Decimal>;
  prefetch: number;
  retryDelayMs: number;
  retryLimit: number;
  reconcileIntervalMs: number;
}

const envSchema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  DATABASE_URL: z.string().min(1),
  RABBITMQ_URL: z.string().min(1),
  USD_RATES_FILE: z.string().min(1).default('config/usd-rates.json'),
  CONSUMER_PREFETCH: z.coerce.number().int().min(1).default(10),
  RETRY_DELAY_MS: z.coerce.number().int().min(1).default(5000),
  RETRY_LIMIT: z.coerce.number().int().min(0).default(60),
  // Node.js timers hold at most a 32-bit delay and fire at once above it.
  RECONCILE_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(2 ** 31 - 1)
    .default(3_600_000),
});

const usdRatesSchema = z
  .record(
    z.string().min(1),
    decimalSchema.refine((rate) => rate.gt(0), 'A rate must be positive'),
  )
  .refine(
    (rates) => rates.USD?.eq(1),
    'The USD rate must be present and equal 1',
  );

/** Fails at startup rather than on the first event when something is missing or malformed. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const vars = parse(envSchema, env, 'environment');
  const rates = parse(
    usdRatesSchema,
    JSON.parse(readFileSync(vars.USD_RATES_FILE, 'utf8')),
    vars.USD_RATES_FILE,
  );
  return {
    port: vars.PORT,
    databaseUrl: vars.DATABASE_URL,
    rabbitmqUrl: vars.RABBITMQ_URL,
    usdRates: new Map(Object.entries(rates)),
    prefetch: vars.CONSUMER_PREFETCH,
    retryDelayMs: vars.RETRY_DELAY_MS,
    retryLimit: vars.RETRY_LIMIT,
    reconcileIntervalMs: vars.RECONCILE_INTERVAL_MS,
  };
}

function parse<T>(schema: z.ZodType<T>, value: unknown, source: string): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new Error(`Invalid ${source}:\n${z.prettifyError(result.error)}`);
  return result.data;
}
