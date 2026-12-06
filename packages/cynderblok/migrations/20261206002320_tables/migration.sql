CREATE TABLE "cynderblok"."principal" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "cynderblok"."principal_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" text NOT NULL,
	"kind" text NOT NULL,
	"ref" text,
	CONSTRAINT "principal_tenant_id_kind_ref_key" UNIQUE NULLS NOT DISTINCT("tenant_id","kind","ref"),
	CONSTRAINT "principal_kind_check" CHECK ("kind" in ('user', 'group', 'everyone')),
	CONSTRAINT "principal_ref_check" CHECK (("kind" = 'everyone') = ("ref" is null))
);
--> statement-breakpoint
ALTER TABLE "cynderblok"."principal" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "cynderblok"."tenant" (
	"id" text PRIMARY KEY,
	"name" text NOT NULL,
	"slug" text UNIQUE,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_id_check" CHECK ("id" <> '')
);
--> statement-breakpoint
ALTER TABLE "cynderblok"."tenant" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "principal_tenant_id_idx" ON "cynderblok"."principal" ("tenant_id");--> statement-breakpoint
ALTER TABLE "cynderblok"."principal" ADD CONSTRAINT "principal_tenant_id_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "cynderblok"."tenant"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "tenant_rows" ON "cynderblok"."principal" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "cynderblok"."principal" AS RESTRICTIVE FOR ALL TO public USING (tenant_id = cynderblok.current_tenant_id()) WITH CHECK (tenant_id = cynderblok.current_tenant_id());--> statement-breakpoint
CREATE POLICY "tenant_rows" ON "cynderblok"."tenant" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "cynderblok"."tenant" AS RESTRICTIVE FOR ALL TO public USING (id = cynderblok.current_tenant_id()) WITH CHECK (id = cynderblok.current_tenant_id());