import { Decimal } from 'decimal.js';
import { z } from 'zod';

/** A non-negative decimal that fits NUMERIC(38,18) with headroom: up to 15 integer and 18 fraction digits. */
const PLAIN_DECIMAL = /^\d{1,15}(\.\d{1,18})?$/;

/** Accepts a JSON number or a decimal string and yields an exact Decimal. */
export const decimalSchema = z
  .union([
    z.string(),
    // Expands exponent notation: String(1e-7) is "1e-7".
    z.number().transform((value) => new Decimal(value).toFixed()),
  ])
  .pipe(z.string().regex(PLAIN_DECIMAL, 'Expected a non-negative decimal'))
  .transform((value) => new Decimal(value));
