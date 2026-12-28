-- قابلة للتكرار: قواعد قائمة قد تملك بعض هذه العناصر مسبقًا.
DO $$ BEGIN
  CREATE TYPE "public"."news_category" AS ENUM('update', 'tip', 'news');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "news_articles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"content" text NOT NULL,
	"category" "news_category" DEFAULT 'news' NOT NULL,
	"image_url" text,
	"is_pinned" boolean DEFAULT false NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "discount_codes" ADD COLUMN IF NOT EXISTS "product_id" uuid;
--> statement-breakpoint
ALTER TABLE "product_packages" ADD COLUMN IF NOT EXISTS "package_type" text DEFAULT 'fixed' NOT NULL;
--> statement-breakpoint
ALTER TABLE "product_packages" ADD COLUMN IF NOT EXISTS "price_per_1000" numeric(18, 8);
--> statement-breakpoint
ALTER TABLE "product_packages" ADD COLUMN IF NOT EXISTS "trader_price_per_1000" numeric(18, 8);
--> statement-breakpoint
ALTER TABLE "product_packages" ADD COLUMN IF NOT EXISTS "cost_price_per_1000" numeric(18, 8);
--> statement-breakpoint
ALTER TABLE "product_packages" ADD COLUMN IF NOT EXISTS "min_qty" numeric(18, 4) DEFAULT '1';
--> statement-breakpoint
ALTER TABLE "product_packages" ADD COLUMN IF NOT EXISTS "max_qty" numeric(18, 4);
--> statement-breakpoint
ALTER TABLE "product_packages" ADD COLUMN IF NOT EXISTS "quantity" numeric(18, 4) DEFAULT '1';
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "membership_tier" text DEFAULT 'standard' NOT NULL;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "discount_codes" ADD CONSTRAINT "discount_codes_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
