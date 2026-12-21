BEGIN;

-- Cron may remove only expired, unused, unreferenced consent material.
-- The runtime role has EXECUTE on this bounded function, never table DELETE.
CREATE FUNCTION "app_private"."prune_expired_donation_consent"("p_limit" INTEGER DEFAULT 100)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE "v_deleted" INTEGER;
BEGIN
  IF "p_limit" IS NULL OR "p_limit" < 1 OR "p_limit" > 100 THEN
    RAISE EXCEPTION 'invalid cleanup limit' USING ERRCODE = '22023';
  END IF;
  WITH candidates AS (
    SELECT c."id" FROM "app_private"."donation_consent" AS c
    WHERE c."expires_at" < pg_catalog.clock_timestamp()
      AND c."consumed_at" IS NULL AND c."verified_at" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "app_private"."donation" AS d WHERE d."consent_id" = c."id")
      AND NOT EXISTS (SELECT 1 FROM "app_private"."donation_publication_audit" AS a WHERE a."consent_id" = c."id")
    ORDER BY c."expires_at", c."id"
    FOR UPDATE OF c SKIP LOCKED LIMIT "p_limit"
  )
  DELETE FROM "app_private"."donation_consent" AS c USING candidates AS x
  WHERE c."id" = x."id";
  GET DIAGNOSTICS "v_deleted" = ROW_COUNT;
  RETURN "v_deleted";
END;
$$;
REVOKE ALL ON FUNCTION "app_private"."prune_expired_donation_consent"(INTEGER)
  FROM PUBLIC, "anon", "authenticated", "service_role", "bawean_app";
GRANT EXECUTE ON FUNCTION "app_private"."prune_expired_donation_consent"(INTEGER) TO "bawean_app";

COMMIT;
