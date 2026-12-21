BEGIN;

ALTER TABLE "app_private"."donor" ADD COLUMN "legacy_public_id" VARCHAR(40);
CREATE UNIQUE INDEX "donor_legacy_public_id_key" ON "app_private"."donor"("legacy_public_id");
ALTER TABLE "app_private"."donor"
  ADD CONSTRAINT "donor_distinct_public_ids_check"
  CHECK ("legacy_public_id" IS NULL OR "legacy_public_id" <> "public_id");
GRANT UPDATE ("legacy_public_id") ON TABLE "app_private"."donor" TO "bawean_app";

COMMIT;
