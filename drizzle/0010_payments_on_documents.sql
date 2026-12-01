ALTER TABLE "payments" ADD COLUMN "for_bill_id" uuid;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_for_bill_id_bills_id_fk" FOREIGN KEY ("for_bill_id") REFERENCES "public"."bills"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payments_for_bill_idx" ON "payments" USING btree ("for_bill_id");