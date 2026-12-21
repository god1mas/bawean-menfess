BEGIN;

-- A donation may be hidden and restored more than once. Keep every event.
DROP INDEX "app_private"."donation_publication_audit_donation_id_action_key";
CREATE INDEX "donation_publication_audit_donation_id_verified_at_idx"
  ON "app_private"."donation_publication_audit"("donation_id", "verified_at" DESC);
ALTER TABLE "app_private"."donation_publication_audit"
  DROP CONSTRAINT "donation_publication_audit_action_check";
ALTER TABLE "app_private"."donation_publication_audit"
  ADD CONSTRAINT "donation_publication_audit_action_check"
  CHECK ("action" IN ('PUBLIC', 'PRIVATE', 'REJECT', 'HIDE', 'UNHIDE')
    AND ("action" <> 'PUBLIC' OR "consent_id" IS NOT NULL));

-- Any change that makes a PUBLIC row visible must retain verified consent.
DROP TRIGGER "donation_verified_consent_guard" ON "app_private"."donation";
CREATE TRIGGER "donation_verified_consent_guard"
  BEFORE INSERT OR UPDATE OF "visibility", "consent_id", "is_hidden"
  ON "app_private"."donation" FOR EACH ROW
  EXECUTE FUNCTION "app_private"."require_verified_donation_consent"();

COMMIT;
