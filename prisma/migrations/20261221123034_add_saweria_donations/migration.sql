BEGIN;

-- CreateEnum
CREATE TYPE "app_private"."DonationVisibility" AS ENUM ('PENDING', 'PUBLIC', 'PRIVATE', 'LEGACY_ANONYMOUS');

-- CreateEnum
CREATE TYPE "app_private"."DonationSource" AS ENUM ('SAWERIA_WEBHOOK', 'LEGACY_IMPORT');

-- CreateTable
CREATE TABLE "app_private"."donor" (
    "id" UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
    "public_id" VARCHAR(40) NOT NULL,
    "identity_hash" BYTEA,
    "identity_key_version" SMALLINT,
    "display_name" VARCHAR(120) NOT NULL,
    "is_hidden" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "donor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_private"."donation_consent" (
    "id" UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
    "identity_hash" BYTEA NOT NULL,
    "identity_key_version" SMALLINT NOT NULL,
    "allow_publication" BOOLEAN NOT NULL,
    "proof_digest" BYTEA,
    "verified_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "consumed_at" TIMESTAMPTZ(6),

    CONSTRAINT "donation_consent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_private"."donation" (
    "id" UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
    "donor_id" UUID NOT NULL,
    "saweria_id" VARCHAR(128) NOT NULL,
    "consent_id" UUID,
    "amount_raw" INTEGER NOT NULL,
    "display_name" VARCHAR(120) NOT NULL,
    "message" TEXT,
    "visibility" "app_private"."DonationVisibility" NOT NULL DEFAULT 'PENDING',
    "source" "app_private"."DonationSource" NOT NULL,
    "is_hidden" BOOLEAN NOT NULL DEFAULT false,
    "donated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "donation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_private"."saweria_webhook_event" (
    "id" UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
    "saweria_id" VARCHAR(128),
    "status" VARCHAR(32) NOT NULL,
    "error_code" VARCHAR(64),
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(6),

    CONSTRAINT "saweria_webhook_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "donor_public_id_key" ON "app_private"."donor"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "donor_identity_hash_key" ON "app_private"."donor"("identity_hash");

-- CreateIndex
CREATE UNIQUE INDEX "donation_consent_proof_digest_key" ON "app_private"."donation_consent"("proof_digest");

-- CreateIndex
CREATE INDEX "donation_consent_identity_hash_created_at_idx" ON "app_private"."donation_consent"("identity_hash", "created_at" DESC);

-- CreateIndex
CREATE INDEX "donation_consent_expires_at_idx" ON "app_private"."donation_consent"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "donation_saweria_id_key" ON "app_private"."donation"("saweria_id");

-- CreateIndex
CREATE UNIQUE INDEX "donation_consent_id_key" ON "app_private"."donation"("consent_id");

-- CreateIndex
CREATE INDEX "donation_donor_id_visibility_donated_at_idx" ON "app_private"."donation"("donor_id", "visibility", "donated_at" DESC);

-- CreateIndex
CREATE INDEX "donation_visibility_is_hidden_donated_at_idx" ON "app_private"."donation"("visibility", "is_hidden", "donated_at" DESC);

-- CreateIndex
CREATE INDEX "saweria_webhook_event_saweria_id_idx" ON "app_private"."saweria_webhook_event"("saweria_id");

-- CreateIndex
CREATE INDEX "saweria_webhook_event_status_received_at_idx" ON "app_private"."saweria_webhook_event"("status", "received_at" DESC);

-- AddForeignKey
ALTER TABLE "app_private"."donation" ADD CONSTRAINT "donation_donor_id_fkey" FOREIGN KEY ("donor_id") REFERENCES "app_private"."donor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app_private"."donation" ADD CONSTRAINT "donation_consent_id_fkey" FOREIGN KEY ("consent_id") REFERENCES "app_private"."donation_consent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Donation integrity constraints

ALTER TABLE "app_private"."donor"
ADD CONSTRAINT "donor_identity_check"
CHECK (
    ("identity_hash" IS NULL AND "identity_key_version" IS NULL)
    OR
    (
        "identity_hash" IS NOT NULL
        AND octet_length("identity_hash") = 32
        AND "identity_key_version" IS NOT NULL
        AND "identity_key_version" > 0
    )
);

ALTER TABLE "app_private"."donation_consent"
ADD CONSTRAINT "donation_consent_integrity_check"
CHECK (
    octet_length("identity_hash") = 32
    AND "identity_key_version" > 0
    AND ("proof_digest" IS NULL OR octet_length("proof_digest") = 32)
    AND "expires_at" > "created_at"
    AND (
        "verified_at" IS NULL
        OR (
            "proof_digest" IS NOT NULL
            AND "verified_at" >= "created_at"
            AND "verified_at" <= "expires_at"
        )
    )
    AND (
        "consumed_at" IS NULL
        OR (
            "verified_at" IS NOT NULL
            AND "consumed_at" >= "verified_at"
            AND "consumed_at" <= "expires_at"
        )
    )
);

ALTER TABLE "app_private"."donation"
ADD CONSTRAINT "donation_positive_amount_check"
CHECK ("amount_raw" > 0);

ALTER TABLE "app_private"."donation"
ADD CONSTRAINT "donation_legacy_privacy_check"
CHECK (
    (
        "source" = 'LEGACY_IMPORT'
        AND "display_name" = 'Hamba Allah'
        AND "visibility" IN ('LEGACY_ANONYMOUS', 'PRIVATE')
        AND "consent_id" IS NULL
    )
    OR
    (
        "source" = 'SAWERIA_WEBHOOK'
        AND "visibility" <> 'LEGACY_ANONYMOUS'
    )
);

ALTER TABLE "app_private"."donation"
ADD CONSTRAINT "donation_public_consent_check"
CHECK (
    "visibility" <> 'PUBLIC'
    OR "consent_id" IS NOT NULL
);

-- Explicit access restrictions

REVOKE ALL ON TABLE
    "app_private"."donor",
    "app_private"."donation",
    "app_private"."donation_consent",
    "app_private"."saweria_webhook_event"
FROM PUBLIC, "anon", "authenticated", "service_role", "bawean_app";

REVOKE ALL ON TYPE "app_private"."DonationVisibility"
FROM PUBLIC, "anon", "authenticated", "service_role", "bawean_app";

REVOKE ALL ON TYPE "app_private"."DonationSource"
FROM PUBLIC, "anon", "authenticated", "service_role", "bawean_app";

GRANT USAGE ON TYPE "app_private"."DonationVisibility" TO "bawean_app";
GRANT USAGE ON TYPE "app_private"."DonationSource" TO "bawean_app";

-- Runtime access: no DELETE or TRUNCATE grants

GRANT SELECT, INSERT ON TABLE
    "app_private"."donor",
    "app_private"."donation",
    "app_private"."donation_consent",
    "app_private"."saweria_webhook_event"
TO "bawean_app";

GRANT UPDATE ("display_name", "is_hidden", "updated_at")
ON TABLE "app_private"."donor" TO "bawean_app";

GRANT UPDATE ("consent_id", "visibility", "is_hidden", "updated_at")
ON TABLE "app_private"."donation" TO "bawean_app";

GRANT UPDATE ("proof_digest", "verified_at", "consumed_at")
ON TABLE "app_private"."donation_consent" TO "bawean_app";

GRANT UPDATE ("status", "error_code", "processed_at")
ON TABLE "app_private"."saweria_webhook_event" TO "bawean_app";

ALTER TABLE "app_private"."donor" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "donor_runtime_select"
ON "app_private"."donor"
FOR SELECT TO "bawean_app"
USING (true);

CREATE POLICY "donor_runtime_insert"
ON "app_private"."donor"
FOR INSERT TO "bawean_app"
WITH CHECK (true);

CREATE POLICY "donor_runtime_update"
ON "app_private"."donor"
FOR UPDATE TO "bawean_app"
USING (true)
WITH CHECK (true);

ALTER TABLE "app_private"."donation" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "donation_runtime_select"
ON "app_private"."donation"
FOR SELECT TO "bawean_app"
USING (true);

CREATE POLICY "donation_runtime_insert"
ON "app_private"."donation"
FOR INSERT TO "bawean_app"
WITH CHECK (true);

CREATE POLICY "donation_runtime_update"
ON "app_private"."donation"
FOR UPDATE TO "bawean_app"
USING (true)
WITH CHECK (true);

ALTER TABLE "app_private"."donation_consent" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "donation_consent_runtime_select"
ON "app_private"."donation_consent"
FOR SELECT TO "bawean_app"
USING (true);

CREATE POLICY "donation_consent_runtime_insert"
ON "app_private"."donation_consent"
FOR INSERT TO "bawean_app"
WITH CHECK (true);

CREATE POLICY "donation_consent_runtime_update"
ON "app_private"."donation_consent"
FOR UPDATE TO "bawean_app"
USING (true)
WITH CHECK (true);

ALTER TABLE "app_private"."saweria_webhook_event" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "saweria_webhook_event_runtime_select"
ON "app_private"."saweria_webhook_event"
FOR SELECT TO "bawean_app"
USING (true);

CREATE POLICY "saweria_webhook_event_runtime_insert"
ON "app_private"."saweria_webhook_event"
FOR INSERT TO "bawean_app"
WITH CHECK (true);

CREATE POLICY "saweria_webhook_event_runtime_update"
ON "app_private"."saweria_webhook_event"
FOR UPDATE TO "bawean_app"
USING (true)
WITH CHECK (true);


COMMIT;
