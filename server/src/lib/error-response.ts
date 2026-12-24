/**
 * Logs unexpected server/upstream errors while returning a safe, generic message to API clients
 * so internal SQLite, filesystem, or stack details are never leaked.
 */
export function safeClientError(
  err: unknown,
  fallbackMessage: string,
  options?: { logContext?: string; nodeEnv?: string }
): string {
  if (options?.nodeEnv !== 'test') {
    const label = options?.logContext ? `[${options.logContext}]` : '[api-error]';
    console.error(label, err);
  }
  return fallbackMessage;
}
