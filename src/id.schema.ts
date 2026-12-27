import { z } from 'zod';

/** Ids in events and in X-Player-Id. PostgreSQL cannot store NUL, no id needs other control characters. */
export const idSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^\P{Cc}*$/u, 'Control characters are not allowed');
