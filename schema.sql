-- RaPid Pi PostgreSQL / Supabase Schema

CREATE TABLE IF NOT EXISTS businesses (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  pi_username TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS drivers (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  pi_username TEXT NOT NULL,
  vehicle_type TEXT NOT NULL,
  service_role TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  assigned_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS radar_presence (
  username TEXT PRIMARY KEY,
  status_text TEXT NOT NULL DEFAULT '',
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS road_alerts (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL DEFAULT 'Pioneer',
  kind TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pioneers (
  username TEXT PRIMARY KEY,
  miles INTEGER NOT NULL DEFAULT 250,
  tx_count INTEGER NOT NULL DEFAULT 0,
  total_pi_spent NUMERIC(12,4) NOT NULL DEFAULT 0,
  referred_by TEXT,
  referrals JSONB NOT NULL DEFAULT '[]'::jsonb,
  badges JSONB NOT NULL DEFAULT '["Early Pioneer"]'::jsonb,
  priority_sos_passes INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS miles_ledger (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL,
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vouchers (
  code TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  reward_type TEXT NOT NULL,
  title TEXT NOT NULL,
  discount_pi NUMERIC(10,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  used_payment_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  used_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS rides (
  id BIGSERIAL PRIMARY KEY,
  username TEXT,
  service_type TEXT NOT NULL,
  vehicle_class TEXT NOT NULL,
  schedule_time TEXT NOT NULL,
  pickup TEXT NOT NULL,
  destination TEXT NOT NULL,
  distance_km NUMERIC(8,2),
  duration_min INTEGER,
  fare_pi NUMERIC(10,2) NOT NULL,
  fare_usdt NUMERIC(10,2),
  pi_usdt_rate NUMERIC(10,4),
  voucher_code TEXT,
  driver_id BIGINT,
  driver_name TEXT,
  driver_pi TEXT,
  driver_vehicle TEXT,
  payment_id TEXT,
  txid TEXT,
  status TEXT NOT NULL DEFAULT 'assigned',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sos_requests (
  id BIGSERIAL PRIMARY KEY,
  username TEXT,
  service_key TEXT NOT NULL,
  service_title TEXT NOT NULL,
  amount_pi NUMERIC(10,2) NOT NULL,
  amount_usdt NUMERIC(10,2),
  pi_usdt_rate NUMERIC(10,4),
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  vehicle_info TEXT NOT NULL DEFAULT '',
  issue_note TEXT NOT NULL DEFAULT '',
  priority BOOLEAN NOT NULL DEFAULT FALSE,
  assigned_provider TEXT,
  payment_id TEXT,
  txid TEXT,
  status TEXT NOT NULL DEFAULT 'dispatched',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS care_orders (
  id BIGSERIAL PRIMARY KEY,
  username TEXT,
  order_type TEXT NOT NULL,
  plan_key TEXT NOT NULL,
  plan_title TEXT NOT NULL,
  amount_pi NUMERIC(10,2) NOT NULL,
  amount_usdt NUMERIC(10,2),
  vehicle_info TEXT NOT NULL DEFAULT '',
  payment_id TEXT,
  txid TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS driver_ratings (
  id BIGSERIAL PRIMARY KEY,
  username TEXT,
  driver_pi TEXT,
  stars INTEGER NOT NULL,
  tip_pi NUMERIC(10,2) NOT NULL DEFAULT 0,
  comment TEXT NOT NULL DEFAULT '',
  payment_id TEXT,
  txid TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payments (
  payment_id TEXT PRIMARY KEY,
  username TEXT,
  purpose TEXT,
  amount_pi NUMERIC(10,4),
  txid TEXT,
  status TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_road_alerts_created ON road_alerts (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_miles_ledger_user ON miles_ledger (username, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vouchers_user ON vouchers (username, status);
CREATE INDEX IF NOT EXISTS idx_rides_user ON rides (username, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sos_user ON sos_requests (username, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_care_user ON care_orders (username, created_at DESC);
