CREATE TABLE "assets_items" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "assets_items_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" varchar(160) NOT NULL,
	"category_id" integer,
	"room" varchar(80),
	"brand" varchar(80),
	"model" varchar(120),
	"serial_number" varchar(120),
	"purchase_date" date,
	"price_paise" bigint,
	"shop" varchar(160),
	"warranty_expiry" date,
	"amc_expiry" date,
	"warranty_reminder_id" integer,
	"amc_reminder_id" integer,
	"status" varchar(12) DEFAULT 'active' NOT NULL,
	"disposal_date" date,
	"disposal_amount_paise" bigint,
	"disposal_notes" text,
	"owner_person_id" integer,
	"is_private" boolean DEFAULT false NOT NULL,
	"notes" text,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assets_services" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "assets_services_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"asset_id" integer NOT NULL,
	"service_date" date NOT NULL,
	"vendor" varchar(160),
	"description" text,
	"cost_paise" bigint,
	"next_due_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assets_items" ADD CONSTRAINT "assets_items_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets_items" ADD CONSTRAINT "assets_items_owner_person_id_people_id_fk" FOREIGN KEY ("owner_person_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets_items" ADD CONSTRAINT "assets_items_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets_services" ADD CONSTRAINT "assets_services_asset_id_assets_items_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assets_items_warranty_idx" ON "assets_items" USING btree ("warranty_expiry");--> statement-breakpoint
CREATE INDEX "assets_items_status_idx" ON "assets_items" USING btree ("status");--> statement-breakpoint
CREATE INDEX "assets_services_asset_idx" ON "assets_services" USING btree ("asset_id");