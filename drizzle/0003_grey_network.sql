CREATE TABLE "auth_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"device_hash" text NOT NULL,
	"ip_hash" text NOT NULL,
	"known_device" boolean NOT NULL,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp NOT NULL,
	"used_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_devices" (
	"user_id" text NOT NULL,
	"device_hash" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "auth_devices_user_device" UNIQUE("user_id","device_hash")
);
--> statement-breakpoint
CREATE TABLE "auth_failures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"device_hash" text NOT NULL,
	"known_device" boolean NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "auth_devices" ADD CONSTRAINT "auth_devices_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auth_codes_email_device" ON "auth_codes" USING btree ("email","device_hash","created_at");--> statement-breakpoint
CREATE INDEX "auth_codes_device" ON "auth_codes" USING btree ("device_hash","created_at");--> statement-breakpoint
CREATE INDEX "auth_codes_ip" ON "auth_codes" USING btree ("ip_hash","created_at");--> statement-breakpoint
CREATE INDEX "auth_failures_email" ON "auth_failures" USING btree ("email","created_at");