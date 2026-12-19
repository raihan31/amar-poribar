CREATE VIEW "comms"."family_media_bytes" AS
  SELECT family_id, COALESCE(SUM(bytes), 0)::bigint AS bytes
  FROM "comms"."media"
  WHERE status = 'ready'
  GROUP BY family_id;
