import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const withRates = (rates: unknown) => {
  const file = join(mkdtempSync(join(tmpdir(), 'rates-')), 'rates.json');
  writeFileSync(file, JSON.stringify(rates));
  return {
    DATABASE_URL: 'postgresql://db',
    RABBITMQ_URL: 'amqp://mq',
    USD_RATES_FILE: file,
  };
};

describe('loadConfig', () => {
  it('reads rates exactly, from strings or numbers', () => {
    const { usdRates } = loadConfig(withRates({ USD: 1, JPY: '0.0067' }));
    expect(usdRates.get('JPY')?.toFixed()).toBe('0.0067');
  });

  it('accepts the rates file shipped with the service', () => {
    const { usdRates } = loadConfig({
      DATABASE_URL: 'postgresql://db',
      RABBITMQ_URL: 'amqp://mq',
    });
    expect(usdRates.get('USD')?.toFixed()).toBe('1');
  });

  it.each([
    ['a zero rate', { USD: 1, EUR: 0 }],
    ['a negative rate', { USD: 1, EUR: -1 }],
    ['a rate that is not a number', { USD: 1, EUR: 'high' }],
    ['no USD', { EUR: 1.08 }],
    ['USD other than 1', { USD: 1.1 }],
  ])('refuses to start with %s', (_name, rates) => {
    expect(() => loadConfig(withRates(rates))).toThrow(/Invalid .*rates\.json/);
  });

  it('names the missing variable', () => {
    expect(() => loadConfig({ RABBITMQ_URL: 'amqp://mq' })).toThrow(
      /DATABASE_URL/,
    );
  });
});
