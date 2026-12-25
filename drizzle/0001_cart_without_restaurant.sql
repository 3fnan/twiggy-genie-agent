ALTER TABLE "carts" DROP CONSTRAINT "carts_restaurant_id_restaurants_id_fk";
--> statement-breakpoint
ALTER TABLE "carts" DROP COLUMN "restaurant_id";