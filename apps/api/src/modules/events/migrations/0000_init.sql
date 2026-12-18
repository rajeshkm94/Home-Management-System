CREATE TABLE "events_birthday_reminders" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "events_birthday_reminders_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"person_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"reminder_id" integer NOT NULL,
	"birthday" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE "events_items" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "events_items_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"title" varchar(160) NOT NULL,
	"kind" varchar(16) DEFAULT 'other' NOT NULL,
	"date" date NOT NULL,
	"end_date" date,
	"start_time" varchar(5),
	"location" varchar(200),
	"notes" text,
	"yearly" boolean DEFAULT false NOT NULL,
	"person_id" integer,
	"remind_days_before" integer,
	"reminder_id" integer,
	"is_private" boolean DEFAULT false NOT NULL,
	"source" varchar(12) DEFAULT 'manual' NOT NULL,
	"source_key" varchar(80),
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "events_birthday_reminders" ADD CONSTRAINT "events_birthday_reminders_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events_birthday_reminders" ADD CONSTRAINT "events_birthday_reminders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events_items" ADD CONSTRAINT "events_items_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events_items" ADD CONSTRAINT "events_items_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "events_bday_rem_idx" ON "events_birthday_reminders" USING btree ("person_id","user_id");--> statement-breakpoint
CREATE INDEX "events_items_date_idx" ON "events_items" USING btree ("date");--> statement-breakpoint
CREATE UNIQUE INDEX "events_items_source_key_idx" ON "events_items" USING btree ("source_key");