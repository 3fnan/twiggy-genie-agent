ALTER TABLE "conversations" ALTER COLUMN "id" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "messages" ALTER COLUMN "parts" SET DATA TYPE json;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "avoid_allergens" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "untracked_allergies" text[] DEFAULT '{}' NOT NULL;