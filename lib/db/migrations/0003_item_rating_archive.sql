ALTER TABLE "items" ADD COLUMN "rating" smallint;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "rating_comment" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "archived" boolean DEFAULT false NOT NULL;
