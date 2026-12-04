CREATE TABLE "tag" (
	"org_id" text DEFAULT kernel.current_org_id() NOT NULL,
	"label" text PRIMARY KEY
);
--> statement-breakpoint
ALTER TABLE "tag" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "tag_org_id_idx" ON "tag" ("org_id");--> statement-breakpoint
ALTER TABLE "tag" ADD CONSTRAINT "tag_org_id_organization_id_fkey" FOREIGN KEY ("org_id") REFERENCES "kernel"."organization"("id");--> statement-breakpoint
CREATE POLICY "tenant_rows" ON "tag" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "tag" AS RESTRICTIVE FOR ALL TO public USING (org_id = kernel.current_org_id()) WITH CHECK (org_id = kernel.current_org_id());