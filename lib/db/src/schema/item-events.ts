import {
  pgTable,
  serial,
  integer,
  text,
  numeric,
  timestamp,
  index,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { itemsTable } from "./items";

// Журнал движений товара и цен. Записи принадлежат владельцу товара;
// при удалении товара каскадно удаляются и его события.
export const itemEventsTable = pgTable(
  "item_events",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    itemId: integer("item_id")
      .notNull()
      .references(() => itemsTable.id, { onDelete: "cascade" }),
    // create | in | out | adjust | move | price | purchase | edit
    type: text("type").notNull(),
    delta: integer("delta"),
    quantityAfter: integer("quantity_after"),
    price: numeric("price", { precision: 14, scale: 2, mode: "number" }),
    reason: text("reason"),
    fromLocation: text("from_location"),
    toLocation: text("to_location"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("item_events_item_idx").on(t.itemId, t.createdAt),
    index("item_events_owner_idx").on(t.userId, t.createdAt),
  ],
);

export type ItemEventRecord = typeof itemEventsTable.$inferSelect;
