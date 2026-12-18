CREATE TABLE "bills_bills" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "bills_bills_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"bill_type" varchar(20) DEFAULT 'electricity' NOT NULL,
	"provider" varchar(120) NOT NULL,
	"consumer_no" varchar(60),
	"period_start" date,
	"period_end" date,
	"bill_date" date,
	"due_date" date NOT NULL,
	"ref_date" date NOT NULL,
	"units" double precision,
	"amount_paise" integer NOT NULL,
	"status" varchar(10) DEFAULT 'unpaid' NOT NULL,
	"paid_on" date,
	"paid_amount_paise" integer,
	"payment_method" varchar(40),
	"remind_days_before" integer DEFAULT 3 NOT NULL,
	"reminder_id" integer,
	"notes" text,
	"is_private" boolean DEFAULT false NOT NULL,
	"owner_person_id" integer,
	"scan_id" integer,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bills_scans" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "bills_scans_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"status" varchar(16) DEFAULT 'awaiting_upload' NOT NULL,
	"attachment_id" integer,
	"raw_text" text,
	"parsed" jsonb,
	"error" varchar(300),
	"bill_id" integer,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bills_bills" ADD CONSTRAINT "bills_bills_owner_person_id_people_id_fk" FOREIGN KEY ("owner_person_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills_bills" ADD CONSTRAINT "bills_bills_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills_scans" ADD CONSTRAINT "bills_scans_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bills_bills_ref_idx" ON "bills_bills" USING btree ("ref_date");--> statement-breakpoint
CREATE INDEX "bills_bills_due_idx" ON "bills_bills" USING btree ("status","due_date");