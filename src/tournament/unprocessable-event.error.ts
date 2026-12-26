/** The event itself is wrong, so a retry cannot help. */
export class UnprocessableEventError extends Error {
  override name = 'UnprocessableEventError';
}
