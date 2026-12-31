import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = path.resolve(__dirname, '../schema.sql');

export function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

export function createDatabase(dbPath = path.resolve(__dirname, '../foalguard.db')) {
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  const schema = fs.readFileSync(SCHEMA_PATH, 'utf8');
  db.exec(schema);
  seedIfEmpty(db);
  return db;
}

function isoDaysOffset(days) {
  const d = new Date(Date.now() + days * 86400 * 1000);
  return d.toISOString().slice(0, 10);
}

function isoMinutesOffset(minutes) {
  return new Date(Date.now() + minutes * 60 * 1000).toISOString();
}

function seedIfEmpty(db) {
  const existing = db.prepare('SELECT COUNT(*) AS cnt FROM farms').get();
  if (existing.cnt > 0) return;

  const now = new Date().toISOString();
  const farmId = 'farm-oakridge';

  db.prepare(`
    INSERT INTO farms (id, name, timezone, primary_contact, backup_contact, escalation_minutes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    farmId,
    'Oakridge Thoroughbreds',
    'America/New_York',
    'Elena Vance (Owner) · +1 (859) 555-0142',
    'Marcus Cole (Barn Manager) · +1 (859) 555-0198',
    5,
    now
  );

  // Users (all 4 roles from PRD)
  const users = [
    ['user-owner', farmId, 'Elena Vance', 'elena@oakridgefarm.com', hashPassword('foalguard123'), 'owner', now],
    ['user-manager', farmId, 'Marcus Cole', 'marcus@oakridgefarm.com', hashPassword('foalguard123'), 'barn_manager', now],
    ['user-staff', farmId, 'Hannah Brooks', 'hannah@oakridgefarm.com', hashPassword('foalguard123'), 'staff', now],
    ['user-vet', farmId, 'Dr. Julian Reyes, DVM', 'jreyes@bluegrassvet.com', hashPassword('foalguard123'), 'vet', now]
  ];
  const insertUser = db.prepare(`
    INSERT INTO users (id, farm_id, name, email, password_hash, role, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const u of users) insertUser.run(...u);

  // Mares
  const mares = [
    [
      'mare-luna', farmId, 'Midnight Luna', 'Thoroughbred', 7, 'Foaling Stall A1',
      isoDaysOffset(-339), isoDaysOffset(1), 'Urgent', 1, isoMinutesOffset(-185),
      'Dr. Julian Reyes · (859) 555-0110',
      'Waxing started 6h ago. Udder full, pelvic ligaments relaxing. Active FoalGuard watch enabled.',
      now
    ],
    [
      'mare-clover', farmId, 'Cloverfield Belle', 'Warmblood', 9, 'Foaling Stall A2',
      isoDaysOffset(-336), isoDaysOffset(4), 'Watch', 1, isoMinutesOffset(-60),
      'Dr. Julian Reyes · (859) 555-0110',
      'Maiden mare. Slight restlessness around 22:00. Monitoring lying-down transitions.',
      now
    ],
    [
      'mare-sienna', farmId, 'Sienna Rose', 'Quarter Horse', 6, 'Stall B3',
      isoDaysOffset(-325), isoDaysOffset(15), 'Normal', 0, null,
      'Dr. Claire Bennett · (859) 555-0174',
      'Appetite strong. Routine evening temp normal (99.4°F).',
      now
    ],
    [
      'mare-apollo', farmId, 'Lady Apollo', 'Thoroughbred', 11, 'Stall B4',
      isoDaysOffset(-312), isoDaysOffset(28), 'Normal', 0, null,
      'Dr. Julian Reyes · (859) 555-0110',
      'Previous uncomplicated foaling in 2024. On evening hay & electrolyte ration.',
      now
    ]
  ];
  const insertMare = db.prepare(`
    INSERT INTO mares (id, farm_id, name, breed, age, stall_number, breeding_date, due_date, risk_status, foalguard_mode, watch_started_at, vet_contact, notes, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const m of mares) insertMare.run(...m);

  // Cameras
  const cameras = [
    ['cam-a1', farmId, 'mare-luna', 'Stall A1 — Wide IR', 'Axis Communications', 'RTSP', 'rtsp://barn-gw.local:8554/stall-a1', 'online', 'Barn A · Stall 1', now],
    ['cam-a2', farmId, 'mare-clover', 'Stall A2 — Overhead', 'Reolink Pro', 'ONVIF', 'onvif://192.168.40.22:8000/stream1', 'online', 'Barn A · Stall 2', now],
    ['cam-b3', farmId, 'mare-sienna', 'Stall B3 — Corner', 'Ubiquiti UniFi (Official)', 'VendorSDK', 'unifi-cam-b3-8841', 'online', 'Barn B · Stall 3', now],
    ['cam-b4', farmId, 'mare-apollo', 'Stall B4 — North', 'Amcrest BarnCam', 'RTSP', 'rtsp://barn-gw.local:8554/stall-b4', 'offline', 'Barn B · Stall 4', isoMinutesOffset(-14)]
  ];
  const insertCam = db.prepare(`
    INSERT INTO cameras (id, farm_id, mare_id, name, vendor, protocol, stream_url_or_device_id, status, location, last_heartbeat_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const c of cameras) insertCam.run(...c);

  // Alert Rules
  const rules = [
    ['rule-1', 'mare-luna', 'prolonged_lying', '30 min continuous lateral recumbency', 'Urgent', 5, 1],
    ['rule-2', 'mare-luna', 'camera_offline', 'Heartbeat lost > 60s in FoalGuard Mode', 'Critical', 5, 1],
    ['rule-3', 'mare-clover', 'restlessness', '4+ pacing/getting-up transitions in 20m', 'Watch', 10, 1]
  ];
  const insertRule = db.prepare(`
    INSERT INTO alert_rules (id, mare_id, type, threshold, severity, escalation_minutes, enabled)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const r of rules) insertRule.run(...r);

  // Alert Events (mix of acknowledged, active unacknowledged, and escalated)
  const alerts = [
    [
      'evt-101', farmId, 'mare-luna', 'cam-a1', 'foaling_suspected',
      'Prolonged Lying & Tail Raising',
      'Midnight Luna has been down laterally for 18 minutes with intermittent abdominal contractions.',
      'Critical', isoMinutesOffset(-3), null, null, 0, null, null,
      '/api/clips/evt-101-preview.mp4'
    ],
    [
      'evt-102', farmId, 'mare-luna', 'cam-a1', 'restlessness',
      'Stall Pacing & Pawing Detected',
      'Staff logged increased restlessness and flank watching during 23:30 check.',
      'Urgent', isoMinutesOffset(-42), 'user-manager', isoMinutesOffset(-39), 0, null, null,
      '/api/clips/evt-102-preview.mp4'
    ],
    [
      'evt-103', farmId, 'mare-clover', 'cam-a2', 'watch_started',
      'FoalGuard Watch Started',
      'Manual FoalGuard Mode activated by Marcus Cole for overnight shift.',
      'Info', isoMinutesOffset(-60), 'user-manager', isoMinutesOffset(-60), 0, null, null,
      null
    ],
    [
      'evt-104', farmId, 'mare-apollo', 'cam-b4', 'camera_offline',
      'Camera Offline — Stall B4',
      'Heartbeat lost from Amcrest BarnCam (rtsp://barn-gw.local:8554/stall-b4).',
      'Watch', isoMinutesOffset(-14), null, null, 1, isoMinutesOffset(-8), 'Marcus Cole (Barn Manager)',
      null
    ]
  ];
  const insertAlert = db.prepare(`
    INSERT INTO alert_events (id, farm_id, mare_id, camera_id, type, title, description, severity, timestamp, acknowledged_by, acknowledged_at, escalated, escalated_at, escalated_to, clip_url)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const a of alerts) insertAlert.run(...a);

  // Health & Environment Records (for trend charts)
  const insertHealth = db.prepare(`
    INSERT INTO health_records (id, mare_id, type, value, numeric_value, unit, timestamp, recorded_by, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const healthSeed = [
    ['hr-1', 'mare-luna', 'temperature', '99.8 °F', 99.8, '°F', isoDaysOffset(-5) + 'T08:00:00Z', 'Hannah Brooks', 'Baseline morning temp'],
    ['hr-2', 'mare-luna', 'temperature', '99.6 °F', 99.6, '°F', isoDaysOffset(-4) + 'T08:00:00Z', 'Hannah Brooks', 'Normal'],
    ['hr-3', 'mare-luna', 'temperature', '99.5 °F', 99.5, '°F', isoDaysOffset(-3) + 'T08:00:00Z', 'Marcus Cole', 'Normal'],
    ['hr-4', 'mare-luna', 'temperature', '99.1 °F', 99.1, '°F', isoDaysOffset(-2) + 'T08:00:00Z', 'Marcus Cole', 'Slight pre-foaling dip'],
    ['hr-5', 'mare-luna', 'temperature', '98.7 °F', 98.7, '°F', isoDaysOffset(-1) + 'T20:00:00Z', 'Elena Vance', 'Notable temp drop; watching closely'],
    ['hr-6', 'mare-luna', 'temperature', '98.5 °F', 98.5, '°F', isoMinutesOffset(-50), 'Marcus Cole', 'Pre-foaling window confirmed'],

    ['hr-7', 'mare-luna', 'weight', '1185 lbs', 1185, 'lbs', isoDaysOffset(-14) + 'T10:00:00Z', 'Marcus Cole', 'Bi-weekly weigh-in'],
    ['hr-8', 'mare-luna', 'weight', '1198 lbs', 1198, 'lbs', isoDaysOffset(-7) + 'T10:00:00Z', 'Marcus Cole', 'Steady late-term gain'],
    ['hr-9', 'mare-luna', 'weight', '1206 lbs', 1206, 'lbs', isoDaysOffset(-1) + 'T10:00:00Z', 'Marcus Cole', 'Healthy weight'],

    ['hr-10', 'mare-luna', 'barn_temp', '58 °F', 58, '°F', isoDaysOffset(-3) + 'T22:00:00Z', 'Barn Sensor A1', '62% RH'],
    ['hr-11', 'mare-luna', 'barn_temp', '56 °F', 56, '°F', isoDaysOffset(-2) + 'T22:00:00Z', 'Barn Sensor A1', '60% RH'],
    ['hr-12', 'mare-luna', 'barn_temp', '55 °F', 55, '°F', isoDaysOffset(-1) + 'T22:00:00Z', 'Barn Sensor A1', '59% RH'],
    ['hr-13', 'mare-luna', 'barn_temp', '57 °F', 57, '°F', isoMinutesOffset(-30), 'Barn Sensor A1', '58% RH · Optimal'],

    ['hr-14', 'mare-luna', 'feeding', '8 lbs Timothy + 2 lbs Mare/Foal grain', null, null, isoMinutesOffset(-240), 'Hannah Brooks', 'Finished 80% of evening hay'],
    ['hr-15', 'mare-clover', 'temperature', '99.4 °F', 99.4, '°F', isoMinutesOffset(-120), 'Hannah Brooks', 'Calm, eating well'],
    ['hr-16', 'mare-clover', 'weight', '1240 lbs', 1240, 'lbs', isoDaysOffset(-2) + 'T09:00:00Z', 'Marcus Cole', 'Good body condition score (6/9)']
  ];
  for (const h of healthSeed) insertHealth.run(...h);

  // Integrations
  const integrations = [
    ['int-1', farmId, 'RTSP / ONVIF Gateway', 'Camera Aggregation', 'vault://barn-gw-rtsp-creds', 'connected'],
    ['int-2', farmId, 'Ubiquiti UniFi Protect SDK', 'Vendor Camera API', 'vault://unifi-official-token', 'connected'],
    ['int-3', farmId, 'Apple Push Notification Service (APNs)', 'Alert Delivery', 'vault://apns-prod-key', 'connected']
  ];
  const insertInt = db.prepare(`
    INSERT INTO integrations (id, farm_id, vendor, category, credentials_ref, status)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  for (const i of integrations) insertInt.run(...i);

  // Initial Audit Log
  db.prepare(`
    INSERT INTO audit_logs (id, farm_id, user_id, user_name, role, action, target_type, target_id, details, timestamp)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'audit-1', farmId, 'user-manager', 'Marcus Cole', 'barn_manager',
    'ENABLE_FOALGUARD_MODE', 'mare', 'mare-luna',
    'Activated FoalGuard Mode for Midnight Luna (Stall A1)', isoMinutesOffset(-185)
  );
}
