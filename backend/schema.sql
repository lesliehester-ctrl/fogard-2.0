-- FoalGuard AI — Core Relational Schema (SQLite & PostgreSQL compatible)

CREATE TABLE IF NOT EXISTS farms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/New_York',
  primary_contact TEXT NOT NULL,
  backup_contact TEXT NOT NULL,
  escalation_minutes INTEGER NOT NULL DEFAULT 5,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'barn_manager', 'staff', 'vet')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mares (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  breed TEXT NOT NULL DEFAULT 'Thoroughbred',
  age INTEGER NOT NULL,
  stall_number TEXT NOT NULL DEFAULT 'Stall 1',
  breeding_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  risk_status TEXT NOT NULL CHECK (risk_status IN ('Normal', 'Watch', 'Urgent')) DEFAULT 'Normal',
  foalguard_mode INTEGER NOT NULL DEFAULT 0,
  watch_started_at TEXT,
  vet_contact TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cameras (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  mare_id TEXT REFERENCES mares(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  vendor TEXT NOT NULL,
  protocol TEXT NOT NULL CHECK (protocol IN ('RTSP', 'ONVIF', 'VendorSDK', 'HLS')),
  stream_url_or_device_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('online', 'offline', 'degraded')) DEFAULT 'online',
  location TEXT NOT NULL,
  last_heartbeat_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_rules (
  id TEXT PRIMARY KEY,
  mare_id TEXT NOT NULL REFERENCES mares(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  threshold TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('Info', 'Watch', 'Urgent', 'Critical')),
  escalation_minutes INTEGER NOT NULL DEFAULT 5,
  enabled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS alert_events (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  mare_id TEXT NOT NULL REFERENCES mares(id) ON DELETE CASCADE,
  camera_id TEXT REFERENCES cameras(id) ON DELETE SET NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('Info', 'Watch', 'Urgent', 'Critical')),
  timestamp TEXT NOT NULL,
  acknowledged_by TEXT REFERENCES users(id),
  acknowledged_at TEXT,
  escalated INTEGER NOT NULL DEFAULT 0,
  escalated_at TEXT,
  escalated_to TEXT,
  clip_url TEXT
);

CREATE TABLE IF NOT EXISTS health_records (
  id TEXT PRIMARY KEY,
  mare_id TEXT NOT NULL REFERENCES mares(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('weight', 'temperature', 'barn_temp', 'barn_humidity', 'feeding', 'treatment', 'behavior')),
  value TEXT NOT NULL,
  numeric_value REAL,
  unit TEXT,
  timestamp TEXT NOT NULL,
  recorded_by TEXT,
  notes TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS integrations (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  vendor TEXT NOT NULL,
  category TEXT NOT NULL,
  credentials_ref TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('connected', 'pending', 'error')) DEFAULT 'connected'
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id),
  user_name TEXT NOT NULL,
  role TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  timestamp TEXT NOT NULL
);
