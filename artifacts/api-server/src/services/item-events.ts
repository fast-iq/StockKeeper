import { db, itemEventsTable } from "@workspace/db";
import { logger } from "../lib/logger";

export type ItemEventType =
  "create" | "in" | "out" | "adjust" | "move" | "price" | "purchase";

export type ItemEventFields = {
  delta?: number | null;
  quantityAfter?: number | null;
  price?: number | null;
  reason?: string | null;
  fromLocation?: string | null;
  toLocation?: string | null;
};

// Журнал никогда не должен ломать основную операцию: ошибки пишутся в лог,
// бизнес-результат остаётся прежним.
export async function recordItemEvent(
  userId: number,
  itemId: number,
  type: ItemEventType,
  fields: ItemEventFields = {},
): Promise<void> {
  try {
    await db
      .insert(itemEventsTable)
      .values({ userId, itemId, type, ...fields });
  } catch (err) {
    logger.error({ err, itemId, type }, "Failed to record item event");
  }
}
