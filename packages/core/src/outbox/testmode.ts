/** The machine settings test mode needs. */
export type TestModeConfig = { testMode: boolean; testAllowList: string[]; testGroupId?: string };

/**
 * For the dispatcher's `allowedThreads` hook: undefined when test mode is off (no restriction), otherwise the
 * only threads the outbox may send to (the allow-list plus the pinned test group).
 */
export function testModeAllowList(machine: TestModeConfig): ReadonlySet<string> | undefined {
  if (!machine.testMode) return undefined;
  const ids = new Set(machine.testAllowList);
  if (machine.testGroupId) ids.add(machine.testGroupId);
  return ids;
}
