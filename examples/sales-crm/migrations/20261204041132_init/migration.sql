CREATE TABLE "company" (
	"org_id" text DEFAULT kernel.current_org_id() NOT NULL,
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "company_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"website" text,
	"owner_id" integer,
	CONSTRAINT "company_org_id_id_key" UNIQUE("org_id","id")
);
--> statement-breakpoint
ALTER TABLE "company" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "contact" (
	"org_id" text DEFAULT kernel.current_org_id() NOT NULL,
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "contact_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"company_id" integer,
	"name" text NOT NULL,
	"email" text,
	"phone" text,
	CONSTRAINT "contact_org_id_id_key" UNIQUE("org_id","id")
);
--> statement-breakpoint
ALTER TABLE "contact" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "lead" (
	"org_id" text DEFAULT kernel.current_org_id() NOT NULL,
	"access_level" integer[] NOT NULL,
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "lead_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"title" text NOT NULL,
	"contact_id" integer,
	"company_id" integer,
	"owner_id" integer,
	"status" text DEFAULT 'new' NOT NULL,
	"value" numeric(12,2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lead_org_id_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "lead_access_level_check" CHECK (cardinality(access_level) > 0),
	CONSTRAINT "lead_status_check" CHECK ("status" in ('new', 'qualified', 'won', 'lost'))
);
--> statement-breakpoint
ALTER TABLE "lead" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "salesperson" (
	"org_id" text DEFAULT kernel.current_org_id() NOT NULL,
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "salesperson_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"email" text NOT NULL,
	CONSTRAINT "salesperson_org_id_id_key" UNIQUE("org_id","id")
);
--> statement-breakpoint
ALTER TABLE "salesperson" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "lead_access_level_idx" ON "lead" USING gin ("access_level");--> statement-breakpoint
CREATE UNIQUE INDEX "salesperson_org_id_email_key" ON "salesperson" ("org_id",lower("email"));--> statement-breakpoint
ALTER TABLE "company" ADD CONSTRAINT "company_org_id_organization_id_fkey" FOREIGN KEY ("org_id") REFERENCES "kernel"."organization"("id");--> statement-breakpoint
ALTER TABLE "company" ADD CONSTRAINT "company_org_id_owner_id_salesperson_org_id_id_fkey" FOREIGN KEY ("org_id","owner_id") REFERENCES "salesperson"("org_id","id");--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_org_id_organization_id_fkey" FOREIGN KEY ("org_id") REFERENCES "kernel"."organization"("id");--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_org_id_company_id_company_org_id_id_fkey" FOREIGN KEY ("org_id","company_id") REFERENCES "company"("org_id","id");--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_org_id_organization_id_fkey" FOREIGN KEY ("org_id") REFERENCES "kernel"."organization"("id");--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_org_id_contact_id_contact_org_id_id_fkey" FOREIGN KEY ("org_id","contact_id") REFERENCES "contact"("org_id","id");--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_org_id_company_id_company_org_id_id_fkey" FOREIGN KEY ("org_id","company_id") REFERENCES "company"("org_id","id");--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_org_id_owner_id_salesperson_org_id_id_fkey" FOREIGN KEY ("org_id","owner_id") REFERENCES "salesperson"("org_id","id");--> statement-breakpoint
ALTER TABLE "salesperson" ADD CONSTRAINT "salesperson_org_id_organization_id_fkey" FOREIGN KEY ("org_id") REFERENCES "kernel"."organization"("id");--> statement-breakpoint
CREATE POLICY "tenant_rows" ON "company" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "company" AS RESTRICTIVE FOR ALL TO public USING (org_id = kernel.current_org_id()) WITH CHECK (org_id = kernel.current_org_id());--> statement-breakpoint
CREATE POLICY "tenant_rows" ON "contact" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "contact" AS RESTRICTIVE FOR ALL TO public USING (org_id = kernel.current_org_id()) WITH CHECK (org_id = kernel.current_org_id());--> statement-breakpoint
CREATE POLICY "tenant_rows" ON "lead" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "lead" AS RESTRICTIVE FOR ALL TO public USING (org_id = kernel.current_org_id()) WITH CHECK (org_id = kernel.current_org_id());--> statement-breakpoint
CREATE POLICY "access_level" ON "lead" AS RESTRICTIVE FOR ALL TO public USING (access_level && kernel.current_reach()) WITH CHECK (access_level && kernel.current_reach());--> statement-breakpoint
CREATE POLICY "tenant_rows" ON "salesperson" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "salesperson" AS RESTRICTIVE FOR ALL TO public USING (org_id = kernel.current_org_id()) WITH CHECK (org_id = kernel.current_org_id());