import {
  pgTable,
  serial,
  integer,
  text,
  timestamp,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { itemsTable } from "./items";
import { locationsTable } from "./locations";

// Сессия обхода полки (режим инвентаризации): время, место, заметка.
// endedAt = null означает активную сессию (не более одной на пользователя —
// индекс частично уникальный, активная только одна).
export const auditSessionsTable = pgTable(
  "audit_sessions",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    locationId: integer("location_id").references(() => locationsTable.id, {
      onDelete: "set null",
    }),
    note: text("note"),
    startedAt: timestamp("started_at").defaultNow().notNull(),
    endedAt: timestamp("ended_at"),
  },
  (t) => [index("audit_sessions_user_idx").on(t.userId, t.startedAt)],
);

// Отметка проверки в сессии: нашли («found») или не нашли («missing»).
// itemName — снимок названия на момент проверки: карточка может быть
// переименована или удалена, отчёт обязан остаться читаемым.
export const auditSessionEntriesTable = pgTable(
  "audit_session_entries",
  {
    id: serial("id").primaryKey(),
    sessionId: integer("session_id")
      .notNull()
      .references(() => auditSessionsTable.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    itemId: integer("item_id").references(() => itemsTable.id, {
      onDelete: "set null",
    }),
    itemName: text("item_name").notNull(),
    result: text("result").notNull(), // found | missing
    quantity: integer("quantity"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    // Одна отметка на товар в сессии: повторная проверка перезаписывает.
    uniqueIndex("audit_session_entries_unique_idx").on(t.sessionId, t.itemId),
  ],
);
