/**
 * Explicitly opt-in error class for safe, actionable domain/validation messages
 * that are intended to be shown directly to API clients (must never include
 * internal SQLite, filesystem path, or stack trace details).
 */
export class UserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserFacingError';
  }
}

/**
 * Returns `err.message` for explicit `UserFacingError` instances; otherwise logs
 * unexpected server/upstream errors and returns a safe, generic fallback message
 * so internal SQLite, filesystem, or stack details are never leaked.
 */
export function safeClientError(
  err: unknown,
  fallbackMessage: string,
  options?: { logContext?: string; nodeEnv?: string }
): string {
  if (err instanceof UserFacingError && err.message.trim().length > 0) {
    return err.message;
  }
  if (options?.nodeEnv !== 'test') {
    const label = options?.logContext ? `[${options.logContext}]` : '[api-error]';
    console.error(label, err);
  }
  return fallbackMessage;
}
