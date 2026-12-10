ALTER TABLE "companies" ADD COLUMN "doc_style" text DEFAULT 'classic' NOT NULL;--> statement-breakpoint
-- AN Tours and Travels gets its own quotation and confirmation look, and is shown on New bill.
UPDATE "companies" SET "doc_style" = 'band', "active" = true WHERE "name" = 'AN Tours and Travels';
