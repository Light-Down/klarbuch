CREATE UNIQUE INDEX `assets_active_entry_unique` ON `assets` (`entry_id`) WHERE "assets"."archived" = 0;--> statement-breakpoint
CREATE INDEX `payments_invoice_id_idx` ON `payments` (`invoice_id`);