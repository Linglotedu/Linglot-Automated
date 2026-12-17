import { definePack } from "@linglot/core";

/**
 * The Linglot pack. Placeholder until Task 29 adds its services, roles and features (group registry,
 * control room); the bot app already loads it so the boot path is the real one.
 */
export const pack = definePack({ id: "linglot", migrations: [], services: () => ({}), features: [] });

export default pack;
