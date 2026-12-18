CREATE TABLE "people_profiles" (
	"person_id" integer PRIMARY KEY NOT NULL,
	"role" varchar(20) DEFAULT 'other' NOT NULL,
	"is_child" boolean DEFAULT false NOT NULL,
	"school" varchar(160),
	"allergies" text,
	"emergency_contact" varchar(200),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "people_profiles" ADD CONSTRAINT "people_profiles_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;