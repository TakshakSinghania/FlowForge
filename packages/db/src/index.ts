import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, Prisma } from "./generated/prisma/client.js";

export * from "./generated/prisma/client.js";
export type Tx = Prisma.TransactionClient;

/**
 * One pooled client per process. `max` is the pg pool size for this process.
 * The session time zone is pinned to UTC: the pg adapter sends timestamps without an offset, so a
 * non-UTC server/session zone would shift every app-written timestamp relative to the DB's now().
 */
export function createPrisma(connectionString: string, max = 10): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, max, options: "-c TimeZone=UTC" }) });
}
