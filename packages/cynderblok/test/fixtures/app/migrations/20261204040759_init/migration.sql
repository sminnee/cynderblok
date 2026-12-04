CREATE TABLE "account" (
	"org_id" text DEFAULT kernel.current_org_id() NOT NULL,
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "account_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	CONSTRAINT "account_org_id_id_key" UNIQUE("org_id","id")
);
--> statement-breakpoint
ALTER TABLE "account" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "country" (
	"code" text PRIMARY KEY,
	"name" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "country" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "document" (
	"org_id" text DEFAULT kernel.current_org_id() NOT NULL,
	"access_level" integer[] NOT NULL,
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "document_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"title" text NOT NULL,
	"account_id" integer,
	CONSTRAINT "document_org_id_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "document_access_level_check" CHECK (cardinality(access_level) > 0)
);
--> statement-breakpoint
ALTER TABLE "document" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "document_access_level_idx" ON "document" USING gin ("access_level");--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_org_id_organization_id_fkey" FOREIGN KEY ("org_id") REFERENCES "kernel"."organization"("id");--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_org_id_organization_id_fkey" FOREIGN KEY ("org_id") REFERENCES "kernel"."organization"("id");--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_org_id_account_id_account_org_id_id_fkey" FOREIGN KEY ("org_id","account_id") REFERENCES "account"("org_id","id");--> statement-breakpoint
CREATE POLICY "tenant_rows" ON "account" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "account" AS RESTRICTIVE FOR ALL TO public USING (org_id = kernel.current_org_id()) WITH CHECK (org_id = kernel.current_org_id());--> statement-breakpoint
CREATE POLICY "shared_read" ON "country" AS PERMISSIVE FOR SELECT TO public USING (true);--> statement-breakpoint
CREATE POLICY "tenant_rows" ON "document" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "document" AS RESTRICTIVE FOR ALL TO public USING (org_id = kernel.current_org_id()) WITH CHECK (org_id = kernel.current_org_id());--> statement-breakpoint
CREATE POLICY "access_level" ON "document" AS RESTRICTIVE FOR ALL TO public USING (access_level && kernel.current_reach()) WITH CHECK (access_level && kernel.current_reach());