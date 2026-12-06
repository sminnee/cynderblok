CREATE TABLE "company" (
	"tenant_id" text DEFAULT cynderblok.current_tenant_id() NOT NULL,
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "company_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"website" text,
	"owner_id" integer,
	CONSTRAINT "company_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "company" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "contact" (
	"tenant_id" text DEFAULT cynderblok.current_tenant_id() NOT NULL,
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "contact_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"company_id" integer,
	"name" text NOT NULL,
	"email" text,
	"phone" text,
	CONSTRAINT "contact_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "contact" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "lead" (
	"tenant_id" text DEFAULT cynderblok.current_tenant_id() NOT NULL,
	"access_level" integer[] NOT NULL,
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "lead_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"title" text NOT NULL,
	"contact_id" integer,
	"company_id" integer,
	"owner_id" integer,
	"status" text DEFAULT 'new' NOT NULL,
	"value" numeric(12,2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lead_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "lead_access_level_check" CHECK (cardinality(access_level) > 0),
	CONSTRAINT "lead_status_check" CHECK ("status" in ('new', 'qualified', 'won', 'lost'))
);
--> statement-breakpoint
ALTER TABLE "lead" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "salesperson" (
	"tenant_id" text DEFAULT cynderblok.current_tenant_id() NOT NULL,
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "salesperson_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"email" text NOT NULL,
	CONSTRAINT "salesperson_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "salesperson" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "lead_access_level_idx" ON "lead" USING gin ("access_level");--> statement-breakpoint
CREATE UNIQUE INDEX "salesperson_tenant_id_email_key" ON "salesperson" ("tenant_id",lower("email"));--> statement-breakpoint
ALTER TABLE "company" ADD CONSTRAINT "company_tenant_id_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "cynderblok"."tenant"("id");--> statement-breakpoint
ALTER TABLE "company" ADD CONSTRAINT "company_tenant_id_owner_id_salesperson_tenant_id_id_fkey" FOREIGN KEY ("tenant_id","owner_id") REFERENCES "salesperson"("tenant_id","id");--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_tenant_id_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "cynderblok"."tenant"("id");--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_tenant_id_company_id_company_tenant_id_id_fkey" FOREIGN KEY ("tenant_id","company_id") REFERENCES "company"("tenant_id","id");--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_tenant_id_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "cynderblok"."tenant"("id");--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_tenant_id_contact_id_contact_tenant_id_id_fkey" FOREIGN KEY ("tenant_id","contact_id") REFERENCES "contact"("tenant_id","id");--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_tenant_id_company_id_company_tenant_id_id_fkey" FOREIGN KEY ("tenant_id","company_id") REFERENCES "company"("tenant_id","id");--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_tenant_id_owner_id_salesperson_tenant_id_id_fkey" FOREIGN KEY ("tenant_id","owner_id") REFERENCES "salesperson"("tenant_id","id");--> statement-breakpoint
ALTER TABLE "salesperson" ADD CONSTRAINT "salesperson_tenant_id_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "cynderblok"."tenant"("id");--> statement-breakpoint
CREATE POLICY "tenant_rows" ON "company" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "company" AS RESTRICTIVE FOR ALL TO public USING (tenant_id = cynderblok.current_tenant_id()) WITH CHECK (tenant_id = cynderblok.current_tenant_id());--> statement-breakpoint
CREATE POLICY "tenant_rows" ON "contact" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "contact" AS RESTRICTIVE FOR ALL TO public USING (tenant_id = cynderblok.current_tenant_id()) WITH CHECK (tenant_id = cynderblok.current_tenant_id());--> statement-breakpoint
CREATE POLICY "tenant_rows" ON "lead" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "lead" AS RESTRICTIVE FOR ALL TO public USING (tenant_id = cynderblok.current_tenant_id()) WITH CHECK (tenant_id = cynderblok.current_tenant_id());--> statement-breakpoint
CREATE POLICY "access_level" ON "lead" AS RESTRICTIVE FOR ALL TO public USING (access_level && cynderblok.current_reach()) WITH CHECK (access_level && cynderblok.current_reach());--> statement-breakpoint
CREATE POLICY "tenant_rows" ON "salesperson" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "salesperson" AS RESTRICTIVE FOR ALL TO public USING (tenant_id = cynderblok.current_tenant_id()) WITH CHECK (tenant_id = cynderblok.current_tenant_id());