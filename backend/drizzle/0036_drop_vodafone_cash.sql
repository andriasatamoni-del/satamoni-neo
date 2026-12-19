UPDATE "payment_methods" SET "settlement_channel" = NULL WHERE "settlement_channel" = 'vodafone_cash';--> statement-breakpoint
ALTER TABLE "payment_methods" DROP CONSTRAINT "payment_methods_settlement_channel_check";--> statement-breakpoint
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_settlement_channel_check" CHECK ("payment_methods"."settlement_channel" = ANY (ARRAY['visa_pos'::text, 'instapay'::text, 'orange_cash'::text]));
