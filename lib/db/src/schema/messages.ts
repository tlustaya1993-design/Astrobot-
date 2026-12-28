import { jsonb, integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

import { conversations } from "./conversations";

// Optional for conversations created before scoped calculations.
export type ChatContext = {
  requestId: string;
  subject: string;
  method: string;
  year?: number;
  asOf: string;
  until?: string;
  profileVersion: string;
  calculationId: string;
  solarCorrection?: boolean;
  status: "pending" | "complete" | "failed";
  extended: boolean;
};

export const messages = pgTable("messages", {
  id: serial("id").primaryKey(),
  conversationId: integer("conversation_id")
    .notNull()
    .references(() => conversations.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  content: text("content").notNull(),
  // 'chat' = pure conversation; 'astro' = contains computed house/planet assignments.
  // Astro messages are excluded from LLM history (system prompt always has fresh data).
  chatContext: jsonb("chat_context").$type<ChatContext>(),
  messageType: text("message_type").default("chat"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const insertMessageSchema = createInsertSchema(messages).omit({
  id: true,
  createdAt: true,
});

export type Message = typeof messages.$inferSelect;
export type InsertMessage = z.infer<typeof insertMessageSchema>;
