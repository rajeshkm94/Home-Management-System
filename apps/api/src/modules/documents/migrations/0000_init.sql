CREATE TABLE "documents_docs" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "documents_docs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"title" varchar(200) NOT NULL,
	"category_id" integer,
	"owner_person_id" integer,
	"is_private" boolean DEFAULT false NOT NULL,
	"doc_number" varchar(100),
	"issued_on" date,
	"expires_on" date,
	"reminder_days" integer DEFAULT 30 NOT NULL,
	"reminder_id" integer,
	"notes" text,
	"text_content" text,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "documents_docs" ADD CONSTRAINT "documents_docs_owner_person_id_people_id_fk" FOREIGN KEY ("owner_person_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents_docs" ADD CONSTRAINT "documents_docs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "documents_docs_expiry_idx" ON "documents_docs" USING btree ("expires_on");