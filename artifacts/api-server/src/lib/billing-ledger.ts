import { and, eq, sql } from "drizzle-orm";
import {
  db,
  messages,
  conversations,
  type ChatContext,
  requestLedgerTable,
  usersTable,
} from "@workspace/db";
import {
  canAffordRequest,
  getPaidUnitsForCharge,
  isUnlimitedEmail,
} from "./billing-policy.js";
import { logger } from "./logger.js";

export class RequestConflict extends Error {}

export class InsufficientBalanceError extends Error {
  constructor() {
    super("insufficient_balance");
    this.name = "InsufficientBalanceError";
  }
}

export type MessageChargeCommit = {
  messageId: number;
  requestCost: number;
  paidUnits: number;
  freeUnits: number;
  unlimited: boolean;
};

/**
 * Atomically: lock user → afford check → insert user message → debit balance → ledger charge.
 */
type DbClient = Pick<typeof db, "transaction">;

export async function commitMessageSend(
  params: {
    sessionId: string;
    conversationId: number;
    content: string;
    subjectKey?: string;
    context?: ChatContext;
    expectedLastId?: number;
    requestCost: number;
  },
  database: DbClient = db,
): Promise<MessageChargeCommit> {
  return database.transaction(async (tx) => {
    await tx.insert(usersTable).values({ sessionId: params.sessionId }).onConflictDoNothing();

    const [owner] = await tx
      .select()
      .from(usersTable)
      .where(eq(usersTable.sessionId, params.sessionId))
      .for("update")
      .limit(1);

    if (!owner) throw new Error("user_not_found");

    if (params.context) {
      // The owner row serializes check + insert across devices and API instances.
      const ctx = params.context;
      const [last] = await tx.select({ id: messages.id, context: messages.chatContext })
        .from(messages).where(eq(messages.conversationId, params.conversationId))
        .orderBy(sql`${messages.id} desc`).limit(1);
      const [duplicate] = await tx.select({ id: messages.id }).from(messages)
        .where(and(eq(messages.conversationId, params.conversationId),
          sql`${messages.chatContext}->>'requestId' = ${ctx.requestId}`)).limit(1);
      if (duplicate || last?.context?.status === "pending" ||
          (last?.id ?? 0) !== params.expectedLastId) throw new RequestConflict();
      const [bound] = await tx.update(conversations).set({
        contactId: ctx.subject === "subject:self" ? null : Number(ctx.subject.split(":").at(-1)),
        contactExtendedMode: ctx.extended,
      }).where(and(eq(conversations.id, params.conversationId), eq(conversations.sessionId, params.sessionId)))
        .returning({ id: conversations.id });
      if (!bound) throw new RequestConflict();
    }

    if (
      !canAffordRequest(
        owner.requestsUsed,
        owner.requestsBalance,
        params.requestCost,
        owner.email,
        owner.freeRequestsLimit,
      )
    ) {
      throw new InsufficientBalanceError();
    }

    const recent = params.context
      ? await tx.select().from(messages).where(eq(messages.conversationId, params.conversationId))
        .orderBy(sql`${messages.id} desc`).limit(2)
      : [];
    const unpaid = recent[0]?.chatContext?.status === "location" && recent[1]?.role === "user" &&
      recent[1].content === params.content && !recent[1].chatContext?.requestId
      ? recent[1]
      : undefined;
    const [inserted] = unpaid
      ? await tx.update(messages).set({
          chatContext: params.context,
          messageType: params.subjectKey ?? unpaid.messageType,
        }).where(eq(messages.id, unpaid.id)).returning({ id: messages.id })
      : await tx
        .insert(messages)
        .values({
          conversationId: params.conversationId,
          role: "user",
          content: params.content,
          chatContext: params.context,
          messageType: params.subjectKey ?? "chat",
        })
        .returning({ id: messages.id });

    const messageId = inserted.id;
    const unlimited = isUnlimitedEmail(owner.email);
    const paidUnits = getPaidUnitsForCharge(
      owner.requestsUsed,
      params.requestCost,
      owner.email,
      owner.freeRequestsLimit,
    );
    const freeUnits = unlimited ? params.requestCost : params.requestCost - paidUnits;

    if (unlimited) {
      await tx
        .update(usersTable)
        .set({
          requestsUsed: sql`${usersTable.requestsUsed} + ${params.requestCost}`,
          updatedAt: new Date(),
        })
        .where(eq(usersTable.sessionId, params.sessionId));
    } else {
      const updated = await tx
        .update(usersTable)
        .set({
          requestsBalance: sql`${usersTable.requestsBalance} - ${paidUnits}`,
          requestsUsed: sql`${usersTable.requestsUsed} + ${params.requestCost}`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(usersTable.sessionId, params.sessionId),
            paidUnits > 0
              ? sql`${usersTable.requestsBalance} >= ${paidUnits}`
              : sql`true`,
          ),
        )
        .returning({ id: usersTable.id });

      if (updated.length === 0) throw new InsufficientBalanceError();
    }

    await tx.insert(requestLedgerTable).values({
      sessionId: params.sessionId,
      userId: owner.id,
      type: "charge",
      amount: params.requestCost,
      idempotencyKey: `charge:msg:${messageId}`,
      refType: "message",
      refId: String(messageId),
      metadata: {
        conversationId: params.conversationId,
        paidUnits,
        freeUnits,
        unlimited,
      },
    });

    logger.info(
      {
        event: "billing.charge",
        sessionId: params.sessionId,
        userId: owner.id,
        messageId,
        conversationId: params.conversationId,
        requestCost: params.requestCost,
        paidUnits,
        freeUnits,
        unlimited,
      },
      "Request charge committed",
    );

    return {
      messageId,
      requestCost: params.requestCost,
      paidUnits,
      freeUnits,
      unlimited,
    };
  });
}

// Database time is shared by all instances. A missing heartbeat (old rows
// or a crash immediately after charge) starts the lease at insertion.
const pending = sql`${messages.role} = 'user' AND ${messages.chatContext}->>'status' = 'pending'`;
const expired = sql`coalesce(to_timestamp((${messages.chatContext}->>'heartbeat')::double precision),
  ${messages.createdAt}) < clock_timestamp() - interval '120 seconds'`;

export async function renewMessageLease(id: number, calculationId: string) {
  const rows = await db.update(messages)
    .set({ chatContext: sql`jsonb_set(${messages.chatContext}, '{heartbeat}', to_jsonb(extract(epoch from clock_timestamp())))` })
    .where(and(eq(messages.id, id), pending,
      sql`${messages.chatContext}->>'calculationId' = ${calculationId}`))
    .returning({ id: messages.id });
  return rows.length === 1;
}

export async function compensateMessageCharge(
  charge: MessageChargeCommit,
  sessionId: string,
  reason: string,
  database: DbClient = db,
): Promise<boolean> {
  return settleFailure(charge.messageId, sessionId, reason, false, database);
}

async function settleFailure(messageId: number, sessionId: string, reason: string,
  staleOnly: boolean, database: DbClient) {
  try {
    return await database.transaction(async (tx) => {
      if (staleOnly) await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);
      const refundKey = `refund:msg:${messageId}`;
      const [owner] = await tx
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(eq(usersTable.sessionId, sessionId))
        .for("update")
        .limit(1);
      if (!owner) return false;

      // Same lock order as send. Re-evaluate the lease under the row lock:
      // successful persistence and compensation cannot both win.
      const [request] = await tx.select({ context: messages.chatContext, conversationId: messages.conversationId })
        .from(messages).where(and(eq(messages.id, messageId), eq(messages.role, "user"),
          staleOnly ? and(pending, expired) : undefined)).for("update");
      if (!request || (request.context && request.context.status !== "pending")) return false;
      const [bound] = await tx.select({ id: conversations.id }).from(conversations)
        .where(and(eq(conversations.id, request.conversationId), eq(conversations.sessionId, sessionId)));
      if (!bound) return false;
      const [debit] = await tx.select().from(requestLedgerTable)
        .where(eq(requestLedgerTable.idempotencyKey, `charge:msg:${messageId}`));
      const paid = debit?.metadata?.paidUnits;
      if (!debit || debit.type !== "charge" || debit.metadata?.conversationId !== request.conversationId ||
          typeof paid !== "number" || !Number.isInteger(paid) || paid < 0 || paid > debit.amount ||
          debit.amount <= 0 || (debit.metadata?.unlimited && paid !== 0)) {
        throw new Error("Missing or inconsistent debit");
      }
      const [existing] = await tx.select({ id: requestLedgerTable.id }).from(requestLedgerTable)
        .where(eq(requestLedgerTable.idempotencyKey, refundKey));
      if (existing) return false;
      if (request.context) {
        await tx.update(messages).set({ chatContext: { ...request.context, status: "failed" } })
          .where(eq(messages.id, messageId));
      }
      // Unlimited calls still increment requestsUsed. Reverse usage, never add credit.
      const charge = { messageId, paidUnits: paid, requestCost: debit.amount };
      await tx
        .update(usersTable)
        .set({
          requestsBalance: sql`${usersTable.requestsBalance} + ${charge.paidUnits}`,
          requestsUsed: sql`GREATEST(0, ${usersTable.requestsUsed} - ${charge.requestCost})`,
          updatedAt: new Date(),
        })
        .where(eq(usersTable.sessionId, sessionId));

      await tx.insert(requestLedgerTable).values({
        sessionId,
        userId: owner.id,
        type: "refund",
        amount: charge.requestCost,
        idempotencyKey: refundKey,
        refType: "message",
        refId: String(charge.messageId),
        metadata: { ...debit.metadata, reason },
      });

      logger.info(
        {
          event: "billing.refund",
          sessionId,
          userId: owner.id,
          messageId: charge.messageId,
          requestCost: charge.requestCost,
          paidUnits: charge.paidUnits,
          reason,
        },
        "Message charge compensated",
      );

      return true;
    });
  } catch (err) {
    logger.error(
      { err, messageId, event: "billing.refund_failed" },
      "Failed to compensate message charge",
    );
    return false;
  }
}

// Bounded keyset scan. A broken ledger entry cannot starve the next batch.
export async function reconcilePending(afterId = 0) {
  const rows = await db.select({ id: messages.id, sessionId: conversations.sessionId })
    .from(messages).innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .where(and(pending, expired, sql`${messages.id} > ${afterId}`))
    .orderBy(messages.id).limit(50);
  let recovered = 0;
  for (const row of rows) {
    if (await settleFailure(row.id, row.sessionId, "lease_expired", true, db)) recovered++;
  }
  if (rows.length) logger.warn({ event: "billing.pending_scan", candidates: rows.length, recovered },
    "Expired message leases");
  return { recovered, cursor: rows.length === 50 ? rows[49]!.id : 0 };
}

export function startPendingRecovery() {
  let cursor = 0;
  async function scan() {
    try {
      cursor = (await reconcilePending(cursor)).cursor;
    } catch (err) {
      logger.error({ err, event: "billing.pending_scan_failed" }, "Will retry pending scan");
    } finally {
      setTimeout(scan, cursor ? 1000 : 30000).unref();
    }
  }
  void scan();
}
