import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createDatabase, hashPassword } from './db.js';
import {
  ROLE_PERMISSIONS,
  hasPermission,
  signToken,
  verifyToken,
  logAudit,
  runEscalationSweep,
  handleCameraStatusChange
} from './engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, '../../frontend');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1e6) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function authenticate(req, db) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    const payload = verifyToken(auth.slice(7));
    if (payload?.userId) {
      const user = db.prepare('SELECT id, farm_id, name, email, role FROM users WHERE id = ?').get(payload.userId);
      if (user) return user;
    }
  }
  return null;
}

export function createAppServer({ dbPath } = {}) {
  const db = createDatabase(dbPath);

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS'
      });
      return res.end();
    }

    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    try {
      // Healthcheck
      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, service: 'foalguard-ai', time: new Date().toISOString() });
      }

      // POST /auth/login
      if (req.method === 'POST' && pathname === '/auth/login') {
        const body = await readJsonBody(req);
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');
        const user = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(email);
        if (!user || user.password_hash !== hashPassword(password)) {
          return sendJson(res, 401, { error: 'Invalid email or password' });
        }
        const token = signToken({ userId: user.id, farmId: user.farm_id, role: user.role });
        logAudit(db, {
          farmId: user.farm_id,
          user,
          action: 'USER_LOGIN',
          targetType: 'user',
          targetId: user.id,
          details: `Signed in as ${user.role}`
        });
        return sendJson(res, 200, {
          token,
          user: {
            id: user.id,
            farm_id: user.farm_id,
            name: user.name,
            email: user.email,
            role: user.role,
            permissions: ROLE_PERMISSIONS[user.role]
          }
        });
      }

      // Quick demo role switcher (authenticated or demo login by userId)
      if (req.method === 'POST' && pathname === '/auth/demo-switch') {
        const body = await readJsonBody(req);
        const user = db.prepare('SELECT id, farm_id, name, email, role FROM users WHERE id = ?').get(body.userId);
        if (!user) return sendJson(res, 404, { error: 'User not found' });
        const token = signToken({ userId: user.id, farmId: user.farm_id, role: user.role });
        return sendJson(res, 200, {
          token,
          user: { ...user, permissions: ROLE_PERMISSIONS[user.role] }
        });
      }

      // All /farms, /mares, /alerts, /cameras endpoints require auth
      const isApiRoute =
        pathname.startsWith('/farms') ||
        pathname.startsWith('/mares') ||
        pathname.startsWith('/alerts') ||
        pathname.startsWith('/cameras');

      if (isApiRoute) {
        const user = authenticate(req, db);
        if (!user) {
          return sendJson(res, 401, { error: 'Unauthorized: Bearer token required' });
        }

        // Run lightweight escalation check on API reads/writes
        runEscalationSweep(db, user.farm_id);

        // GET /farms/:id
        let m = pathname.match(/^\/farms\/([^/]+)$/);
        if (req.method === 'GET' && m) {
          const farm = db.prepare('SELECT * FROM farms WHERE id = ?').get(m[1]);
          if (!farm) return sendJson(res, 404, { error: 'Farm not found' });
          const users = db.prepare('SELECT id, farm_id, name, email, role, created_at FROM users WHERE farm_id = ?').all(farm.id);
          const integrations = db.prepare('SELECT * FROM integrations WHERE farm_id = ?').all(farm.id);
          const auditLogs = db.prepare('SELECT * FROM audit_logs WHERE farm_id = ? ORDER BY timestamp DESC LIMIT 30').all(farm.id);
          return sendJson(res, 200, { farm, users, integrations, auditLogs });
        }

        // POST /farms/:id/escalation-sweep
        m = pathname.match(/^\/farms\/([^/]+)\/escalation-sweep$/);
        if (req.method === 'POST' && m) {
          const escalated = runEscalationSweep(db, m[1]);
          return sendJson(res, 200, { escalated_count: escalated.length, escalated });
        }

        // GET /farms/:id/mares (and /farms/:id/mare alias)
        m = pathname.match(/^\/farms\/([^/]+)\/mares?$/);
        if (req.method === 'GET' && m) {
          const mares = db.prepare('SELECT * FROM mares WHERE farm_id = ? ORDER BY due_date ASC').all(m[1]);
          const enriched = mares.map((mare) => {
            const activeAlerts = db.prepare(
              'SELECT COUNT(*) AS cnt FROM alert_events WHERE mare_id = ? AND acknowledged_at IS NULL'
            ).get(mare.id).cnt;
            const camera = db.prepare('SELECT id, name, status, protocol FROM cameras WHERE mare_id = ? LIMIT 1').get(mare.id);
            const daysUntilDue = Math.ceil((new Date(mare.due_date) - Date.now()) / (86400 * 1000));
            return { ...mare, foalguard_mode: Boolean(mare.foalguard_mode), active_alerts: activeAlerts, camera, days_until_due: daysUntilDue };
          });
          return sendJson(res, 200, { mares: enriched });
        }

        // POST /farms/:id/mares
        if (req.method === 'POST' && m) {
          if (!hasPermission(user.role, 'canEditMares')) {
            return sendJson(res, 403, { error: `Role '${user.role}' cannot create mares` });
          }
          const body = await readJsonBody(req);
          if (!body.name || !body.due_date) {
            return sendJson(res, 400, { error: 'name and due_date are required' });
          }
          const id = `mare-${crypto.randomUUID().slice(0, 8)}`;
          const now = new Date().toISOString();
          db.prepare(`
            INSERT INTO mares (id, farm_id, name, breed, age, stall_number, breeding_date, due_date, risk_status, foalguard_mode, vet_contact, notes, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            id,
            m[1],
            body.name,
            body.breed || 'Thoroughbred',
            Number(body.age || 6),
            body.stall_number || 'Stall C1',
            body.breeding_date || now.slice(0, 10),
            body.due_date,
            body.risk_status || 'Normal',
            body.foalguard_mode ? 1 : 0,
            body.vet_contact || 'Dr. Julian Reyes · (859) 555-0110',
            body.notes || '',
            now
          );
          logAudit(db, { farmId: m[1], user, action: 'CREATE_MARE', targetType: 'mare', targetId: id, details: `Added mare ${body.name}` });
          const created = db.prepare('SELECT * FROM mares WHERE id = ?').get(id);
          return sendJson(res, 201, { mare: { ...created, foalguard_mode: Boolean(created.foalguard_mode) } });
        }

        // GET /mares/:id
        m = pathname.match(/^\/mares\/([^/]+)$/);
        if (req.method === 'GET' && m) {
          const mare = db.prepare('SELECT * FROM mares WHERE id = ?').get(m[1]);
          if (!mare) return sendJson(res, 404, { error: 'Mare not found' });
          const camera = db.prepare('SELECT * FROM cameras WHERE mare_id = ?').get(mare.id);
          const rules = db.prepare('SELECT * FROM alert_rules WHERE mare_id = ?').all(mare.id);
          const daysUntilDue = Math.ceil((new Date(mare.due_date) - Date.now()) / (86400 * 1000));
          return sendJson(res, 200, {
            mare: { ...mare, foalguard_mode: Boolean(mare.foalguard_mode), days_until_due: daysUntilDue },
            camera,
            rules
          });
        }

        // PATCH /mares/:id
        if (req.method === 'PATCH' && m) {
          const mare = db.prepare('SELECT * FROM mares WHERE id = ?').get(m[1]);
          if (!mare) return sendJson(res, 404, { error: 'Mare not found' });
          const body = await readJsonBody(req);

          // Staff can toggle FoalGuard watch even if they can't edit general mare profile
          const onlyFoalGuardToggle = Object.keys(body).every((k) => k === 'foalguard_mode' || k === 'risk_status');
          if (onlyFoalGuardToggle) {
            if (!hasPermission(user.role, 'canTriggerWatch') && !hasPermission(user.role, 'canEditMares')) {
              return sendJson(res, 403, { error: `Role '${user.role}' cannot update FoalGuard watch state` });
            }
          } else if (!hasPermission(user.role, 'canEditMares')) {
            return sendJson(res, 403, { error: `Role '${user.role}' cannot edit mare profiles` });
          }

          const now = new Date().toISOString();
          const nextFoalGuard = body.foalguard_mode !== undefined ? (body.foalguard_mode ? 1 : 0) : mare.foalguard_mode;
          const watchStartedAt =
            body.foalguard_mode === true && !mare.foalguard_mode
              ? now
              : body.foalguard_mode === false
              ? null
              : mare.watch_started_at;

          db.prepare(`
            UPDATE mares SET
              name = ?, breed = ?, age = ?, stall_number = ?, due_date = ?,
              risk_status = ?, foalguard_mode = ?, watch_started_at = ?,
              vet_contact = ?, notes = ?, updated_at = ?
            WHERE id = ?
          `).run(
            body.name ?? mare.name,
            body.breed ?? mare.breed,
            body.age !== undefined ? Number(body.age) : mare.age,
            body.stall_number ?? mare.stall_number,
            body.due_date ?? mare.due_date,
            body.risk_status ?? mare.risk_status,
            nextFoalGuard,
            watchStartedAt,
            body.vet_contact ?? mare.vet_contact,
            body.notes ?? mare.notes,
            now,
            mare.id
          );

          if (body.foalguard_mode !== undefined && nextFoalGuard !== mare.foalguard_mode) {
            const evtId = `evt-${crypto.randomUUID().slice(0, 8)}`;
            db.prepare(`
              INSERT INTO alert_events (id, farm_id, mare_id, type, title, description, severity, timestamp, acknowledged_by, acknowledged_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              evtId,
              mare.farm_id,
              mare.id,
              nextFoalGuard ? 'watch_started' : 'watch_ended',
              nextFoalGuard ? 'FoalGuard Watch Started' : 'FoalGuard Watch Ended',
              nextFoalGuard
                ? `${user.name} enabled FoalGuard Mode for ${mare.name}.`
                : `${user.name} ended FoalGuard Mode for ${mare.name}.`,
              'Info',
              now,
              user.id,
              now
            );
          }

          logAudit(db, {
            farmId: mare.farm_id,
            user,
            action: 'UPDATE_MARE',
            targetType: 'mare',
            targetId: mare.id,
            details: `Updated fields: ${Object.keys(body).join(', ')}`
          });

          const updated = db.prepare('SELECT * FROM mares WHERE id = ?').get(mare.id);
          return sendJson(res, 200, { mare: { ...updated, foalguard_mode: Boolean(updated.foalguard_mode) } });
        }

        // GET /farms/:id/alerts
        m = pathname.match(/^\/farms\/([^/]+)\/alerts$/);
        if (req.method === 'GET' && m) {
          const alerts = db.prepare(`
            SELECT a.*, m.name AS mare_name, m.stall_number, m.foalguard_mode, u.name AS acknowledged_by_name
            FROM alert_events a
            JOIN mares m ON m.id = a.mare_id
            LEFT JOIN users u ON u.id = a.acknowledged_by
            WHERE a.farm_id = ?
            ORDER BY a.timestamp DESC
          `).all(m[1]);
          return sendJson(res, 200, { alerts });
        }

        // GET /mares/:id/alerts
        m = pathname.match(/^\/mares\/([^/]+)\/alerts$/);
        if (req.method === 'GET' && m) {
          const alerts = db.prepare(`
            SELECT a.*, u.name AS acknowledged_by_name
            FROM alert_events a
            LEFT JOIN users u ON u.id = a.acknowledged_by
            WHERE a.mare_id = ?
            ORDER BY a.timestamp DESC
          `).all(m[1]);
          return sendJson(res, 200, { alerts });
        }

        // POST /mares/:id/alerts (manual watch/foaling alert trigger)
        if (req.method === 'POST' && m) {
          if (!hasPermission(user.role, 'canTriggerWatch')) {
            return sendJson(res, 403, { error: `Role '${user.role}' cannot trigger alerts` });
          }
          const mare = db.prepare('SELECT * FROM mares WHERE id = ?').get(m[1]);
          if (!mare) return sendJson(res, 404, { error: 'Mare not found' });
          const body = await readJsonBody(req);
          const camera = db.prepare('SELECT id FROM cameras WHERE mare_id = ? LIMIT 1').get(mare.id);
          const id = `evt-${crypto.randomUUID().slice(0, 8)}`;
          const now = new Date().toISOString();
          const severity = body.severity || 'Urgent';
          const type = body.type || 'foaling_suspected';
          const title = body.title || 'Foaling Suspected (Manual Trigger)';
          const description = body.description || `Triggered by ${user.name} (${ROLE_PERMISSIONS[user.role].label}).`;

          db.prepare(`
            INSERT INTO alert_events (id, farm_id, mare_id, camera_id, type, title, description, severity, timestamp, clip_url)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(id, mare.farm_id, mare.id, camera?.id || null, type, title, description, severity, now, camera ? `/api/clips/${id}.mp4` : null);

          if (severity === 'Critical' || severity === 'Urgent') {
            db.prepare('UPDATE mares SET risk_status = ?, updated_at = ? WHERE id = ?').run('Urgent', now, mare.id);
          }

          logAudit(db, {
            farmId: mare.farm_id,
            user,
            action: 'TRIGGER_ALERT',
            targetType: 'alert',
            targetId: id,
            details: `${severity}: ${title} for ${mare.name}`
          });

          const created = db.prepare('SELECT * FROM alert_events WHERE id = ?').get(id);
          return sendJson(res, 201, { alert: created });
        }

        // POST /alerts/:id/ack
        m = pathname.match(/^\/alerts\/([^/]+)\/ack$/);
        if (req.method === 'POST' && m) {
          if (!hasPermission(user.role, 'canAckAlerts')) {
            return sendJson(res, 403, { error: `Role '${user.role}' cannot acknowledge alerts` });
          }
          const alert = db.prepare('SELECT * FROM alert_events WHERE id = ?').get(m[1]);
          if (!alert) return sendJson(res, 404, { error: 'Alert not found' });
          const now = new Date().toISOString();
          db.prepare('UPDATE alert_events SET acknowledged_by = ?, acknowledged_at = ? WHERE id = ?').run(user.id, now, alert.id);
          logAudit(db, {
            farmId: alert.farm_id,
            user,
            action: 'ACK_ALERT',
            targetType: 'alert',
            targetId: alert.id,
            details: `Acknowledged ${alert.severity} alert "${alert.title}"`
          });
          const updated = db.prepare(`
            SELECT a.*, u.name AS acknowledged_by_name
            FROM alert_events a
            LEFT JOIN users u ON u.id = a.acknowledged_by
            WHERE a.id = ?
          `).get(alert.id);
          return sendJson(res, 200, { alert: updated });
        }

        // GET /farms/:id/cameras
        m = pathname.match(/^\/farms\/([^/]+)\/cameras$/);
        if (req.method === 'GET' && m) {
          const cameras = db.prepare(`
            SELECT c.*, m.name AS mare_name, m.foalguard_mode, m.risk_status
            FROM cameras c
            LEFT JOIN mares m ON m.id = c.mare_id
            WHERE c.farm_id = ?
          `).all(m[1]);
          return sendJson(res, 200, { cameras });
        }

        // POST /farms/:id/cameras
        if (req.method === 'POST' && m) {
          if (!hasPermission(user.role, 'canManageCameras')) {
            return sendJson(res, 403, { error: `Role '${user.role}' cannot add cameras` });
          }
          const body = await readJsonBody(req);
          if (!body.name || !body.stream_url_or_device_id) {
            return sendJson(res, 400, { error: 'name and stream_url_or_device_id are required' });
          }
          const id = `cam-${crypto.randomUUID().slice(0, 8)}`;
          const now = new Date().toISOString();
          db.prepare(`
            INSERT INTO cameras (id, farm_id, mare_id, name, vendor, protocol, stream_url_or_device_id, status, location, last_heartbeat_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            id,
            m[1],
            body.mare_id || null,
            body.name,
            body.vendor || 'Generic ONVIF',
            body.protocol || 'RTSP',
            body.stream_url_or_device_id,
            'online',
            body.location || 'Barn A',
            now
          );
          logAudit(db, { farmId: m[1], user, action: 'ADD_CAMERA', targetType: 'camera', targetId: id, details: `Added ${body.protocol || 'RTSP'} camera ${body.name}` });
          const created = db.prepare('SELECT * FROM cameras WHERE id = ?').get(id);
          return sendJson(res, 201, { camera: created });
        }

        // PATCH /cameras/:id/status
        m = pathname.match(/^\/cameras\/([^/]+)\/status$/);
        if (req.method === 'PATCH' && m) {
          if (!hasPermission(user.role, 'canManageCameras')) {
            return sendJson(res, 403, { error: `Role '${user.role}' cannot change camera status` });
          }
          const camera = db.prepare('SELECT * FROM cameras WHERE id = ?').get(m[1]);
          if (!camera) return sendJson(res, 404, { error: 'Camera not found' });
          const body = await readJsonBody(req);
          const status = body.status === 'offline' ? 'offline' : 'online';
          const generatedAlert = handleCameraStatusChange(db, camera, status, user);
          const updated = db.prepare('SELECT * FROM cameras WHERE id = ?').get(camera.id);
          return sendJson(res, 200, { camera: updated, generatedAlert });
        }

        // GET /cameras/:id/stream-token
        m = pathname.match(/^\/cameras\/([^/]+)\/stream-token$/);
        if (req.method === 'GET' && m) {
          if (!hasPermission(user.role, 'canViewCameras')) {
            return sendJson(res, 403, { error: 'Permission denied' });
          }
          const camera = db.prepare('SELECT * FROM cameras WHERE id = ?').get(m[1]);
          if (!camera) return sendJson(res, 404, { error: 'Camera not found' });
          const streamToken = signToken({ cameraId: camera.id, userId: user.id, protocol: camera.protocol }, 300);
          return sendJson(res, 200, {
            camera_id: camera.id,
            protocol: camera.protocol,
            hls_gateway_url: `/streams/${camera.id}/index.m3u8?token=${streamToken}`,
            token: streamToken,
            expires_in_seconds: 300
          });
        }

        // GET /mares/:id/health-records
        m = pathname.match(/^\/mares\/([^/]+)\/health-records$/);
        if (req.method === 'GET' && m) {
          const records = db.prepare('SELECT * FROM health_records WHERE mare_id = ? ORDER BY timestamp ASC').all(m[1]);
          return sendJson(res, 200, { records });
        }

        // POST /mares/:id/health-records
        if (req.method === 'POST' && m) {
          if (!hasPermission(user.role, 'canAddHealthRecords')) {
            return sendJson(res, 403, { error: `Role '${user.role}' cannot add health records` });
          }
          const mare = db.prepare('SELECT * FROM mares WHERE id = ?').get(m[1]);
          if (!mare) return sendJson(res, 404, { error: 'Mare not found' });
          const body = await readJsonBody(req);
          if (!body.type || !body.value) {
            return sendJson(res, 400, { error: 'type and value are required' });
          }
          const id = `hr-${crypto.randomUUID().slice(0, 8)}`;
          const now = new Date().toISOString();
          const parsedNum = body.numeric_value !== undefined ? Number(body.numeric_value) : parseFloat(body.value);
          db.prepare(`
            INSERT INTO health_records (id, mare_id, type, value, numeric_value, unit, timestamp, recorded_by, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            id,
            mare.id,
            body.type,
            String(body.value),
            Number.isFinite(parsedNum) ? parsedNum : null,
            body.unit || null,
            body.timestamp || now,
            user.name,
            body.notes || ''
          );
          logAudit(db, {
            farmId: mare.farm_id,
            user,
            action: 'ADD_HEALTH_RECORD',
            targetType: 'health_record',
            targetId: id,
            details: `${body.type}: ${body.value} for ${mare.name}`
          });
          const created = db.prepare('SELECT * FROM health_records WHERE id = ?').get(id);
          return sendJson(res, 201, { record: created });
        }

        // GET /mares/:id/export (Vet Export)
        m = pathname.match(/^\/mares\/([^/]+)\/export$/);
        if (req.method === 'GET' && m) {
          if (!hasPermission(user.role, 'canExportVet')) {
            return sendJson(res, 403, { error: `Role '${user.role}' cannot generate vet exports` });
          }
          const mare = db.prepare('SELECT * FROM mares WHERE id = ?').get(m[1]);
          if (!mare) return sendJson(res, 404, { error: 'Mare not found' });
          const farm = db.prepare('SELECT id, name, timezone FROM farms WHERE id = ?').get(mare.farm_id);
          const alerts = db.prepare(`
            SELECT a.id, a.type, a.title, a.description, a.severity, a.timestamp, a.acknowledged_at, a.escalated, a.clip_url, u.name AS acknowledged_by
            FROM alert_events a
            LEFT JOIN users u ON u.id = a.acknowledged_by
            WHERE a.mare_id = ?
            ORDER BY a.timestamp DESC
          `).all(mare.id);
          const healthRecords = db.prepare('SELECT * FROM health_records WHERE mare_id = ? ORDER BY timestamp DESC').all(mare.id);

          logAudit(db, {
            farmId: mare.farm_id,
            user,
            action: 'VET_EXPORT',
            targetType: 'mare',
            targetId: mare.id,
            details: `Exported clinical summary (${alerts.length} alerts, ${healthRecords.length} health records)`
          });

          return sendJson(res, 200, {
            export_version: '1.0',
            generated_at: new Date().toISOString(),
            generated_by: `${user.name} (${ROLE_PERMISSIONS[user.role].label})`,
            disclaimer: 'FoalGuard AI is a monitoring companion and is not a veterinary diagnostic device.',
            farm,
            mare: { ...mare, foalguard_mode: Boolean(mare.foalguard_mode) },
            alert_timeline: alerts,
            selected_clips: alerts.filter((a) => a.clip_url).map((a) => ({ alert_id: a.id, title: a.title, timestamp: a.timestamp, clip_url: a.clip_url })),
            health_records: healthRecords
          });
        }

        // PATCH /farms/:id/users/:userId/role
        m = pathname.match(/^\/farms\/([^/]+)\/users\/([^/]+)\/role$/);
        if (req.method === 'PATCH' && m) {
          if (!hasPermission(user.role, 'canManageRoles')) {
            return sendJson(res, 403, { error: 'Only Owners can change user roles' });
          }
          const body = await readJsonBody(req);
          if (!ROLE_PERMISSIONS[body.role]) {
            return sendJson(res, 400, { error: 'Invalid role' });
          }
          db.prepare('UPDATE users SET role = ? WHERE id = ? AND farm_id = ?').run(body.role, m[2], m[1]);
          logAudit(db, { farmId: m[1], user, action: 'UPDATE_ROLE', targetType: 'user', targetId: m[2], details: `Changed role to ${body.role}` });
          const updated = db.prepare('SELECT id, farm_id, name, email, role FROM users WHERE id = ?').get(m[2]);
          return sendJson(res, 200, { user: updated });
        }

        return sendJson(res, 404, { error: 'API endpoint not found' });
      }

      // Serve Static Frontend
      let filePath = path.join(FRONTEND_DIR, pathname === '/' ? 'index.html' : pathname);
      if (!filePath.startsWith(FRONTEND_DIR)) {
        return sendJson(res, 403, { error: 'Forbidden' });
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(FRONTEND_DIR, 'index.html');
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    } catch (err) {
      console.error('[FoalGuard Error]', err);
      sendJson(res, 500, { error: err.message || 'Internal server error' });
    }
  });

  // Periodic background escalation sweep every 30s
  const sweepTimer = setInterval(() => {
    try {
      runEscalationSweep(db);
    } catch (e) {
      console.error('[Escalation Sweep Error]', e);
    }
  }, 30000);
  sweepTimer.unref();

  return { server, db };
}

// Start server when run directly
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const { server } = createAppServer();
  server.listen(port, '0.0.0.0', () => {
    console.log(`FoalGuard AI Command Center & API listening on http://localhost:${port}`);
  });
}
