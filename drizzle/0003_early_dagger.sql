CREATE TABLE "card_installments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"charge_on" date NOT NULL,
	"amount_cents" integer NOT NULL,
	"assumed_paid" boolean DEFAULT false NOT NULL,
	CONSTRAINT "card_installments_purchase_number" UNIQUE("purchase_id","number")
);
--> statement-breakpoint
CREATE TABLE "card_purchases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"account_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"name" text NOT NULL,
	"purchase_date" date NOT NULL,
	"installments_total" integer NOT NULL,
	"debt_included" boolean DEFAULT false NOT NULL,
	"cancelled_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD COLUMN "charge_day" integer;--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD COLUMN "payment_account_id" uuid;--> statement-breakpoint
ALTER TABLE "entries" ADD COLUMN "card_installment_id" uuid;--> statement-breakpoint
ALTER TABLE "entries" ADD COLUMN "loan_id" uuid;--> statement-breakpoint
ALTER TABLE "entries" ADD COLUMN "pays_on" date;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "payroll_moved_at" timestamp;--> statement-breakpoint
ALTER TABLE "card_installments" ADD CONSTRAINT "card_installments_purchase_id_card_purchases_id_fk" FOREIGN KEY ("purchase_id") REFERENCES "public"."card_purchases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_purchases" ADD CONSTRAINT "card_purchases_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_purchases" ADD CONSTRAINT "card_purchases_account_id_bank_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_purchases" ADD CONSTRAINT "card_purchases_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "card_installments_charge_on" ON "card_installments" USING btree ("charge_on");--> statement-breakpoint
CREATE INDEX "card_purchases_user" ON "card_purchases" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_payment_account_id_bank_accounts_id_fk" FOREIGN KEY ("payment_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entries" ADD CONSTRAINT "entries_card_installment_id_card_installments_id_fk" FOREIGN KEY ("card_installment_id") REFERENCES "public"."card_installments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entries" ADD CONSTRAINT "entries_loan_id_loans_id_fk" FOREIGN KEY ("loan_id") REFERENCES "public"."loans"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entries" ADD CONSTRAINT "entries_card_installment" UNIQUE("card_installment_id");--> statement-breakpoint
-- Relleno de datos (a mano). Solo se toca lo que casa sin duda; el resto queda a NULL.
UPDATE "bank_accounts" SET "charge_day" = 5 WHERE "type" = 'credit_card';--> statement-breakpoint
-- Cuenta de cargo: la corriente del mismo usuario y banco, si solo hay una. Un banco en blanco no casa.
UPDATE "bank_accounts" AS card SET "payment_account_id" = own."id"
FROM (
	SELECT "user_id", lower(trim("bank")) AS "bank", (array_agg("id"))[1] AS "id"
	FROM "bank_accounts" WHERE "type" = 'checking' AND trim("bank") <> ''
	GROUP BY "user_id", lower(trim("bank")) HAVING count(*) = 1
) AS own
WHERE card."type" = 'credit_card' AND card."user_id" = own."user_id" AND lower(trim(card."bank")) = own."bank";--> statement-breakpoint
-- Partidas de préstamos: la pareja partida-préstamo tiene que ser única en los dos sentidos.
WITH pairs AS (
	SELECT e."id" AS "entry_id", l."id" AS "loan_id",
		count(*) OVER (PARTITION BY e."id") AS "loans_per_entry",
		count(*) OVER (PARTITION BY l."id", e."kind") AS "entries_per_loan"
	FROM "entries" e
	JOIN "loans" l ON e."account_id" = l."account_id" AND e."amount_cents" = l."amount_cents" AND (
		(e."kind" = 'loan_out' AND e."month_id" = l."lent_month_id" AND e."name" = 'Préstamo a ' || l."person")
		OR (e."kind" = 'loan_repayment' AND e."month_id" = l."repaid_month_id" AND e."name" = l."person" || ' te devuelve')
	)
)
UPDATE "entries" SET "loan_id" = pairs."loan_id" FROM pairs
WHERE "entries"."id" = pairs."entry_id" AND pairs."loans_per_entry" = 1 AND pairs."entries_per_loan" = 1;
