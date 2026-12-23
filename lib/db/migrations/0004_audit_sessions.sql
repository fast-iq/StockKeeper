CREATE TABLE IF NOT EXISTS "audit_sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"location_id" integer,
	"note" text,
	"started_at" timestamp DEFAULT now() NOT NULL,
	"ended_at" timestamp,
	CONSTRAINT "audit_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "audit_sessions_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audit_session_entries" (
	"id" serial PRIMARY KEY NOT NULL,
	"session_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"item_id" integer,
	"item_name" text NOT NULL,
	"result" text NOT NULL,
	"quantity" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "audit_session_entries_session_id_audit_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "audit_sessions"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "audit_session_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "audit_session_entries_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_sessions_user_idx" ON "audit_sessions" USING btree ("user_id","started_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "audit_session_entries_unique_idx" ON "audit_session_entries" USING btree ("session_id","item_id");
