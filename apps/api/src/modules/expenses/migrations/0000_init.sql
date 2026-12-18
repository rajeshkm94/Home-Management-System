CREATE TABLE "expenses_budgets" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "expenses_budgets_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"category_id" integer NOT NULL,
	"amount_paise" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "expenses_expenses" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "expenses_expenses_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"amount_paise" integer NOT NULL,
	"spent_on" date NOT NULL,
	"description" varchar(300) NOT NULL,
	"category_id" integer,
	"payer_id" integer,
	"payment_method" varchar(20) DEFAULT 'upi' NOT NULL,
	"merchant" varchar(160),
	"notes" text,
	"is_private" boolean DEFAULT false NOT NULL,
	"recurring_id" integer,
	"import_hash" varchar(64),
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "expenses_recurring" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "expenses_recurring_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"description" varchar(300) NOT NULL,
	"amount_paise" integer NOT NULL,
	"category_id" integer,
	"payer_id" integer,
	"payment_method" varchar(20) DEFAULT 'upi' NOT NULL,
	"merchant" varchar(160),
	"is_private" boolean DEFAULT false NOT NULL,
	"rrule" varchar(255) NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"next_date" date,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "expenses_expenses" ADD CONSTRAINT "expenses_expenses_payer_id_people_id_fk" FOREIGN KEY ("payer_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses_expenses" ADD CONSTRAINT "expenses_expenses_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses_recurring" ADD CONSTRAINT "expenses_recurring_payer_id_people_id_fk" FOREIGN KEY ("payer_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses_recurring" ADD CONSTRAINT "expenses_recurring_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "expenses_budgets_cat_uq" ON "expenses_budgets" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "expenses_expenses_date_idx" ON "expenses_expenses" USING btree ("spent_on");--> statement-breakpoint
CREATE INDEX "expenses_expenses_cat_idx" ON "expenses_expenses" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "expenses_expenses_hash_idx" ON "expenses_expenses" USING btree ("import_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "expenses_expenses_recurring_uq" ON "expenses_expenses" USING btree ("recurring_id","spent_on");