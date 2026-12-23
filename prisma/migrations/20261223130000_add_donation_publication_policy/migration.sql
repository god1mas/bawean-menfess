BEGIN;

ALTER TABLE "app_private"."donation"
ADD COLUMN "publication_policy_version" SMALLINT NOT NULL DEFAULT 1;

ALTER TABLE "app_private"."donation"
ADD CONSTRAINT "donation_publication_policy_check"
CHECK (
    "publication_policy_version" = 1
    OR (
        "publication_policy_version" = 2
        AND "source" = 'SAWERIA_WEBHOOK'
        AND "consent_id" IS NULL
        AND "visibility" IN ('PUBLIC', 'PRIVATE')
    )
);

ALTER TABLE "app_private"."donation"
DROP CONSTRAINT "donation_public_consent_check";

ALTER TABLE "app_private"."donation"
ADD CONSTRAINT "donation_public_consent_check"
CHECK (
    "visibility" <> 'PUBLIC'
    OR "consent_id" IS NOT NULL
    OR "publication_policy_version" = 2
);

CREATE OR REPLACE FUNCTION
"app_private"."require_verified_donation_consent"()
RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW."publication_policy_version"
           IS DISTINCT FROM OLD."publication_policy_version" THEN
            RAISE EXCEPTION 'publication policy is immutable'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    IF NEW."visibility" = 'PUBLIC'
       AND NEW."publication_policy_version" = 1
       AND NOT EXISTS (
           SELECT 1
           FROM "app_private"."donation_consent" AS c
           JOIN "app_private"."donor" AS r
             ON r."id" = NEW."donor_id"
           WHERE c."id" = NEW."consent_id"
             AND c."allow_publication" = true
             AND c."proof_digest" IS NOT NULL
             AND c."verified_at" IS NOT NULL
             AND c."consumed_at" IS NOT NULL
             AND c."expires_at" > c."consumed_at"
             AND c."identity_hash" = r."identity_hash"
             AND c."identity_key_version" = r."identity_key_version"
       ) THEN
        RAISE EXCEPTION 'verified transaction consent required for public donation'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER "donation_verified_consent_guard"
ON "app_private"."donation";

CREATE TRIGGER "donation_verified_consent_guard"
BEFORE INSERT OR UPDATE OF
    "visibility", "consent_id", "is_hidden",
    "publication_policy_version"
ON "app_private"."donation"
FOR EACH ROW EXECUTE FUNCTION
"app_private"."require_verified_donation_consent"();

COMMIT;