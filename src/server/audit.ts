import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "./db";
import type { Tx } from "./tx";

/** Append-only audit trail. A database trigger (migration
 *  `integrity_foundation`) blocks UPDATE/DELETE. Pass `tx` to record the
 *  entry in the same transaction as the change it describes. */
export async function audit(entry: {
  actorId?: string;
  actorName?: string;
  action: string;
  entityType: string;
  entityId: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  reason?: string;
}, tx: Tx = db) {
  await tx.auditLog.create({ data: entry });
}
