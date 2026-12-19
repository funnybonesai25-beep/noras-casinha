-- Move the stale entries left by the old n8n workflow out of the live bookings table.
CREATE TABLE IF NOT EXISTS bookings_n8n_archive AS SELECT *, now() AS archived_at FROM bookings WHERE false;
INSERT INTO bookings_n8n_archive SELECT *, now() FROM bookings WHERE feed_key IS NULL AND source IN ('airbnb','agoda','wandrtravel');
ALTER TABLE bookings_n8n_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bookings_n8n_archive FROM anon, authenticated;
DELETE FROM bookings WHERE feed_key IS NULL AND source IN ('airbnb','agoda','wandrtravel')
  AND external_uid IN (SELECT external_uid FROM bookings_n8n_archive);
