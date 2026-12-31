import crypto from 'node:crypto';

const TOKEN_SECRET = process.env.FOALGUARD_SECRET || 'foalguard-dev-secret-key-2026';

export const ROLE_PERMISSIONS = {
  owner: {
    label: 'Owner',
    canViewCameras: true,
    canAckAlerts: true,
    canTriggerWatch: true,
    canEditMares: true,
    canManageCameras: true,
    canManageRoles: true,
    canAddHealthRecords: true,
    canExportVet: true
  },
  barn_manager: {
    label: 'Barn Manager',
    canViewCameras: true,
    canAckAlerts: true,
    canTriggerWatch: true,
    canEditMares: true,
    canManageCameras: true,
    canManageRoles: false,
    canAddHealthRecords: true,
    canExportVet: true
  },
  staff: {
    label: 'Barn Staff',
    canViewCameras: true,
    canAckAlerts: true,
    canTriggerWatch: true,
    canEditMares: false,
    canManageCameras: false,
    canManageRoles: false,
    canAddHealthRecords: true,
    canExportVet: false
  },
  vet: {
    label: 'Veterinarian',
    canViewCameras: true,
    canAckAlerts: false,
    canTriggerWatch: false,
    canEditMares: false,
    canManageCameras: false,
    canManageRoles: false,
    canAddHealthRecords: true,
    canExportVet: true
  }
};

export function hasPermission(role, permissionKey) {
  return Boolean(ROLE_PERMISSIONS[role]?.[permissionKey]);
}

export function signToken(payload, ttlSeconds = 86400) {
  const data = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds
  };
  const encoded = Buffer.from(JSON.stringify(data)).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(encoded).digest('base64url');
  if (sig !== expected) return null;
  try {
    const data = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (data.exp && data.exp < Math.floor(Date.now() / 1000)) return null;
    return data;
  } catch {
    return null;
  }
}

export function logAudit(db, { farmId, user, action, targetType, targetId, details = '' }) {
  const id = `audit-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(`
    INSERT INTO audit_logs (id, farm_id, user_id, user_name, role, action, target_type, target_id, details, timestamp)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    farmId,
    user?.id || null,
    user?.name || 'System',
    user?.role || 'system',
    action,
    targetType,
    targetId,
    details,
    new Date().toISOString()
  );
}

/**
 * Escalates unacknowledged Urgent/Critical alerts past the farm's escalation window.
 * Per PRD Section 8: if unacknowledged in 5-10 minutes, notify backup contact.
 */
export function runEscalationSweep(db, farmId = null) {
  const farms = farmId
    ? db.prepare('SELECT * FROM farms WHERE id = ?').all(farmId)
    : db.prepare('SELECT * FROM farms').all();

  const escalatedEvents = [];
  const nowMs = Date.now();

  for (const farm of farms) {
    const cutoffIso = new Date(nowMs - farm.escalation_minutes * 60 * 1000).toISOString();
    const candidates = db.prepare(`
      SELECT * FROM alert_events
      WHERE farm_id = ?
        AND severity IN ('Urgent', 'Critical')
        AND acknowledged_at IS NULL
        AND escalated = 0
        AND timestamp <= ?
    `).all(farm.id, cutoffIso);

    for (const evt of candidates) {
      const nowIso = new Date().toISOString();
      db.prepare(`
        UPDATE alert_events
        SET escalated = 1, escalated_at = ?, escalated_to = ?
        WHERE id = ?
      `).run(nowIso, farm.backup_contact, evt.id);

      logAudit(db, {
        farmId: farm.id,
        user: null,
        action: 'ESCALATE_ALERT',
        targetType: 'alert',
        targetId: evt.id,
        details: `Auto-escalated ${evt.severity} alert "${evt.title}" to ${farm.backup_contact} after ${farm.escalation_minutes}m unacknowledged`
      });

      escalatedEvents.push({ ...evt, escalated: 1, escalated_at: nowIso, escalated_to: farm.backup_contact });
    }
  }

  return escalatedEvents;
}

/**
 * Evaluates camera offline status and creates a Critical alert if the mare is in FoalGuard Mode.
 */
export function handleCameraStatusChange(db, camera, newStatus, actor) {
  const nowIso = new Date().toISOString();
  db.prepare('UPDATE cameras SET status = ?, last_heartbeat_at = ? WHERE id = ?').run(newStatus, nowIso, camera.id);

  if (newStatus === 'offline' && camera.mare_id) {
    const mare = db.prepare('SELECT * FROM mares WHERE id = ?').get(camera.mare_id);
    if (mare) {
      const isFoalGuard = mare.foalguard_mode === 1;
      const severity = isFoalGuard ? 'Critical' : 'Watch';
      const evtId = `evt-${crypto.randomUUID().slice(0, 8)}`;
      const title = `Camera Offline — ${mare.stall_number}`;
      const description = isFoalGuard
        ? `${camera.name} lost heartbeat while ${mare.name} is in active FoalGuard Mode.`
        : `${camera.name} lost heartbeat (${camera.protocol}).`;

      db.prepare(`
        INSERT INTO alert_events (id, farm_id, mare_id, camera_id, type, title, description, severity, timestamp)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(evtId, camera.farm_id, mare.id, camera.id, 'camera_offline', title, description, severity, nowIso);

      logAudit(db, {
        farmId: camera.farm_id,
        user: actor,
        action: 'CAMERA_OFFLINE_ALERT',
        targetType: 'camera',
        targetId: camera.id,
        details: `Generated ${severity} alert ${evtId} for ${mare.name}`
      });

      return db.prepare('SELECT * FROM alert_events WHERE id = ?').get(evtId);
    }
  }
  return null;
}
