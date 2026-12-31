import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../src/server.js';

let server;
let baseUrl;
let tmpDbPath;
let ownerToken;
let vetToken;

before(async () => {
  tmpDbPath = path.join(os.tmpdir(), `foalguard-test-${Date.now()}.db`);
  const app = createAppServer({ dbPath: tmpDbPath });
  server = app.server;
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  if (fs.existsSync(tmpDbPath)) fs.unlinkSync(tmpDbPath);
});

async function req(p, opts = {}) {
  const res = await fetch(`${baseUrl}${p}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) }
  });
  const data = await res.json();
  return { status: res.status, data };
}

describe('FoalGuard AI MVP API', () => {
  it('authenticates owner and vet via POST /auth/login', async () => {
    const ownerRes = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'elena@oakridgefarm.com', password: 'foalguard123' })
    });
    assert.equal(ownerRes.status, 200);
    assert.ok(ownerRes.data.token);
    ownerToken = ownerRes.data.token;

    const vetRes = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'jreyes@bluegrassvet.com', password: 'foalguard123' })
    });
    assert.equal(vetRes.status, 200);
    vetToken = vetRes.data.token;
  });

  it('lists and creates mares under a farm', async () => {
    const listRes = await req('/farms/farm-oakridge/mares', {
      headers: { Authorization: `Bearer ${ownerToken}` }
    });
    assert.equal(listRes.status, 200);
    assert.ok(listRes.data.mares.length >= 4);

    const createRes = await req('/farms/farm-oakridge/mares', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ name: 'Test Mare', due_date: '2027-02-15', age: 8 })
    });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.data.mare.name, 'Test Mare');
  });

  it('enforces RBAC: vet cannot acknowledge alerts or create mares', async () => {
    const mareCreate = await req('/farms/farm-oakridge/mares', {
      method: 'POST',
      headers: { Authorization: `Bearer ${vetToken}` },
      body: JSON.stringify({ name: 'Blocked Mare', due_date: '2027-03-01' })
    });
    assert.equal(mareCreate.status, 403);

    const ackRes = await req('/alerts/evt-101/ack', {
      method: 'POST',
      headers: { Authorization: `Bearer ${vetToken}` }
    });
    assert.equal(ackRes.status, 403);
  });

  it('generates Critical alert when FoalGuard Mode camera goes offline', async () => {
    const camRes = await req('/cameras/cam-a1/status', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ status: 'offline' })
    });
    assert.equal(camRes.status, 200);
    assert.equal(camRes.data.generatedAlert.severity, 'Critical');
    assert.equal(camRes.data.generatedAlert.type, 'camera_offline');

    // Restore online
    await req('/cameras/cam-a1/status', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ status: 'online' })
    });
  });

  it('issues signed camera stream tokens and logs health records + vet export', async () => {
    const tokRes = await req('/cameras/cam-a1/stream-token', {
      headers: { Authorization: `Bearer ${ownerToken}` }
    });
    assert.equal(tokRes.status, 200);
    assert.ok(tokRes.data.token);

    const hrRes = await req('/mares/mare-luna/health-records', {
      method: 'POST',
      headers: { Authorization: `Bearer ${vetToken}` },
      body: JSON.stringify({ type: 'temperature', value: '98.6 °F', notes: 'Vet check' })
    });
    assert.equal(hrRes.status, 201);

    const expRes = await req('/mares/mare-luna/export', {
      headers: { Authorization: `Bearer ${vetToken}` }
    });
    assert.equal(expRes.status, 200);
    assert.equal(expRes.data.mare.id, 'mare-luna');
    assert.ok(Array.isArray(expRes.data.alert_timeline));
    assert.ok(Array.isArray(expRes.data.health_records));
  });
});
