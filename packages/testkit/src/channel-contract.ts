import { beforeAll, describe, expect, it } from "vitest";
import { channelContractChecks, CONTRACT_CHECK_IDS, type Channel, type CheckResult, type IncomingEvent } from "@linglot/core";

export type ContractSubject = {
  channel: Channel;
  deliver?: (e: Partial<IncomingEvent>) => void;
  canSend: boolean;
  testThreadId?: string;
};

/** A vitest block that runs the core channel contract against whatever `make` builds. */
export function runChannelContract(name: string, make: () => Promise<ContractSubject>): void {
  describe(`channel contract: ${name}`, () => {
    let results: CheckResult[] = [];

    beforeAll(async () => {
      const { channel, deliver, canSend, testThreadId } = await make();
      results = await channelContractChecks(channel, {
        canSend,
        ...(testThreadId !== undefined ? { testThreadId } : {}),
        ...(deliver ? { deliver } : {}),
      });
    });

    for (const id of CONTRACT_CHECK_IDS) {
      it(id, (ctx) => {
        const result = results.find((r) => r.id === id);
        expect(result, `no result for ${id}`).toBeDefined();
        if (result?.skipped) ctx.skip();
        expect(result?.ok, result?.detailVi).toBe(true);
      });
    }
  });
}
