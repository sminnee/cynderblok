CREATE TABLE "tag" (
	"tenant_id" text DEFAULT cynderblok.current_tenant_id() NOT NULL,
	"label" text PRIMARY KEY
);
--> statement-breakpoint
ALTER TABLE "tag" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "tag_tenant_id_idx" ON "tag" ("tenant_id");--> statement-breakpoint
ALTER TABLE "tag" ADD CONSTRAINT "tag_tenant_id_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "cynderblok"."tenant"("id");--> statement-breakpoint
CREATE POLICY "tenant_rows" ON "tag" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "tag" AS RESTRICTIVE FOR ALL TO public USING (tenant_id = cynderblok.current_tenant_id()) WITH CHECK (tenant_id = cynderblok.current_tenant_id());