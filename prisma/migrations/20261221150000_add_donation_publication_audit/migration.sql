BEGIN;

CREATE TABLE "app_private"."donation_publication_audit" (
  "id" UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "donation_id" UUID NOT NULL,
  "consent_id" UUID,
  "actor_user_id" UUID NOT NULL,
  "action" VARCHAR(16) NOT NULL,
  "verified_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "donation_publication_audit_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "donation_publication_audit_action_check"
    CHECK ("action" IN ('PUBLIC', 'PRIVATE') AND ("action" <> 'PUBLIC' OR "consent_id" IS NOT NULL)),
  CONSTRAINT "donation_publication_audit_donation_id_fkey"
    FOREIGN KEY ("donation_id") REFERENCES "app_private"."donation"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "donation_publication_audit_consent_id_fkey"
    FOREIGN KEY ("consent_id") REFERENCES "app_private"."donation_consent"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "donation_publication_audit_actor_user_id_fkey"
    FOREIGN KEY ("actor_user_id") REFERENCES "app_private"."auth_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "donation_publication_audit_donation_id_action_key"
  ON "app_private"."donation_publication_audit"("donation_id", "action");
CREATE INDEX "donation_publication_audit_actor_user_id_verified_at_idx"
  ON "app_private"."donation_publication_audit"("actor_user_id", "verified_at" DESC);

REVOKE ALL ON TABLE "app_private"."donation_publication_audit"
  FROM PUBLIC, "anon", "authenticated", "service_role", "bawean_app";
GRANT SELECT, INSERT ON TABLE "app_private"."donation_publication_audit" TO "bawean_app";
ALTER TABLE "app_private"."donation_publication_audit" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "donation_publication_audit_runtime_select"
  ON "app_private"."donation_publication_audit" FOR SELECT TO "bawean_app" USING (true);
CREATE POLICY "donation_publication_audit_runtime_insert"
  ON "app_private"."donation_publication_audit" FOR INSERT TO "bawean_app" WITH CHECK (true);

CREATE FUNCTION "app_private"."reject_donation_publication_audit_change"()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'donation publication audit is append-only' USING ERRCODE = '42501';
END;
$$;
REVOKE ALL ON FUNCTION "app_private"."reject_donation_publication_audit_change"()
  FROM PUBLIC, "anon", "authenticated", "service_role", "bawean_app";
CREATE TRIGGER "donation_publication_audit_append_only"
  BEFORE UPDATE OR DELETE ON "app_private"."donation_publication_audit"
  FOR EACH ROW EXECUTE FUNCTION "app_private"."reject_donation_publication_audit_change"();

CREATE FUNCTION "app_private"."require_verified_donation_consent"()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW."visibility" = 'PUBLIC' AND NOT EXISTS (
    SELECT 1 FROM "app_private"."donation_consent" AS c
    WHERE c."id" = NEW."consent_id"
      AND c."allow_publication" = true
      AND c."proof_digest" IS NOT NULL
      AND c."verified_at" IS NOT NULL
      AND c."consumed_at" IS NOT NULL
      AND c."expires_at" > c."consumed_at"
      AND c."identity_hash" = (
        SELECT r."identity_hash" FROM "app_private"."donor" AS r WHERE r."id" = NEW."donor_id"
      )
  ) THEN
    RAISE EXCEPTION 'verified transaction consent required for public donation' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION "app_private"."require_verified_donation_consent"()
  FROM PUBLIC, "anon", "authenticated", "service_role", "bawean_app";
CREATE TRIGGER "donation_verified_consent_guard"
  BEFORE INSERT OR UPDATE OF "visibility", "consent_id" ON "app_private"."donation"
  FOR EACH ROW EXECUTE FUNCTION "app_private"."require_verified_donation_consent"();

ALTER TABLE "app_private"."rate_limit_bucket"
  DROP CONSTRAINT "rate_limit_bucket_scope_check";
ALTER TABLE "app_private"."rate_limit_bucket"
  ADD CONSTRAINT "rate_limit_bucket_scope_check"
  CHECK ("scope" IN ('submission', 'tracking', 'admin-login', 'donation-consent'));

CREATE OR REPLACE FUNCTION "app_private"."consume_rate_limit"(
  "p_scope" TEXT, "p_identifier_digest" BYTEA, "p_identifier_key_version" SMALLINT
) RETURNS TABLE ("allowed" BOOLEAN, "remaining" INTEGER, "retry_after_seconds" INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  "v_now" TIMESTAMPTZ(6) := clock_timestamp();
  "v_limit" INTEGER;
  "v_window_seconds" INTEGER;
  "v_window_started_at" TIMESTAMPTZ(6);
  "v_expires_at" TIMESTAMPTZ(6);
  "v_request_count" INTEGER;
BEGIN
  IF "p_identifier_digest" IS NULL OR octet_length("p_identifier_digest") <> 32
     OR "p_identifier_key_version" IS NULL OR "p_identifier_key_version" <= 0 THEN
    RAISE EXCEPTION 'invalid rate-limit identifier' USING ERRCODE = '22023';
  END IF;
  CASE "p_scope"
    WHEN 'submission' THEN "v_limit" := 5; "v_window_seconds" := 3600;
    WHEN 'tracking' THEN "v_limit" := 30; "v_window_seconds" := 600;
    WHEN 'admin-login' THEN "v_limit" := 5; "v_window_seconds" := 900;
    WHEN 'donation-consent' THEN "v_limit" := 5; "v_window_seconds" := 3600;
    ELSE RAISE EXCEPTION 'invalid rate-limit scope' USING ERRCODE = '22023';
  END CASE;
  "v_window_started_at" := date_bin(make_interval(secs => "v_window_seconds"), "v_now", TIMESTAMPTZ '1970-01-01 00:00:00+00');
  "v_expires_at" := "v_window_started_at" + make_interval(secs => "v_window_seconds");
  WITH "expired" AS (
    SELECT "scope", "identifier_key_version", "identifier_digest", "window_started_at"
    FROM "app_private"."rate_limit_bucket"
    WHERE "expires_at" <= "v_now" ORDER BY "expires_at" FOR UPDATE SKIP LOCKED LIMIT 32
  )
  DELETE FROM "app_private"."rate_limit_bucket" AS b USING "expired" AS e
  WHERE b."scope" = e."scope" AND b."identifier_key_version" = e."identifier_key_version"
    AND b."identifier_digest" = e."identifier_digest" AND b."window_started_at" = e."window_started_at";
  INSERT INTO "app_private"."rate_limit_bucket" AS b
    ("scope", "identifier_key_version", "identifier_digest", "window_started_at", "request_count", "expires_at", "updated_at")
  VALUES ("p_scope", "p_identifier_key_version", "p_identifier_digest", "v_window_started_at", 1, "v_expires_at", "v_now")
  ON CONFLICT ("scope", "identifier_key_version", "identifier_digest", "window_started_at") DO UPDATE
    SET "request_count" = b."request_count" + 1, "updated_at" = "v_now"
    WHERE b."request_count" < "v_limit" OR ("p_scope" <> 'donation-consent' AND b."request_count" = "v_limit")
  RETURNING b."request_count" INTO "v_request_count";
  IF NOT FOUND THEN "v_request_count" := "v_limit" + 1; END IF;
  RETURN QUERY SELECT "v_request_count" <= "v_limit", GREATEST("v_limit" - "v_request_count", 0),
    GREATEST(CEIL(EXTRACT(EPOCH FROM ("v_expires_at" - "v_now")))::INTEGER, 1);
END;
$$;
REVOKE ALL ON FUNCTION "app_private"."consume_rate_limit"(TEXT, BYTEA, SMALLINT)
  FROM PUBLIC, "anon", "authenticated", "service_role", "bawean_app";
GRANT EXECUTE ON FUNCTION "app_private"."consume_rate_limit"(TEXT, BYTEA, SMALLINT) TO "bawean_app";

COMMIT;
