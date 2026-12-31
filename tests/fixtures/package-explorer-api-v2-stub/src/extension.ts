/**
 * Test-only API v2 stub for the A2 fail-closed acceptance.
 *
 * It deliberately exposes only `{ apiVersion: 2 }`: no API methods, no views
 * and no commands. A consumer that ignores the version and calls API methods
 * would fail with a TypeError instead of the expected structured error code.
 */

export interface StubApiV2 {
  readonly apiVersion: 2;
}

export function activate(): StubApiV2 {
  return { apiVersion: 2 };
}
