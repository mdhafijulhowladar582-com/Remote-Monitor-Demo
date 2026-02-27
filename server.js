const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

function createStore() {
  return {
    devices: new Map(),
    actionLogs: [],
    sseClients: new Set()
  };
}

function writeJson(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function addLog(store, action, deviceId, allowed, detail = {}) {
  const record = {
    id: store.actionLogs.length + 1,
    time: new Date().toISOString(),
    action,
    deviceId,
    allowed,
    detail
  };
  store.actionLogs.unshift(record);
  if (store.actionLogs.length > 200) store.actionLogs.pop();
  return record;
}

function snapshot(store) {
  return {
    type: 'snapshot',
    devices: Array.from(store.devices.values()),
    logs: store.actionLogs.slice(0, 20)
  };
}

function sendEvent(res, event, payload) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function broadcast(store) {
  const data = snapshot(store);
  for (const res of store.sseClients) sendEvent(res, 'snapshot', data);
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk.toString();
      if (body.length > 1_000_000) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(reqPath, res) {
  const base = path.join(__dirname, 'public');
  const fullPath = path.join(base, reqPath === '/' ? 'index.html' : reqPath.replace(/^\//, ''));
  if (!fullPath.startsWith(base)) {
    writeJson(res, 403, { error: 'Forbidden' });
    return;
  }
  fs.readFile(fullPath, (err, content) => {
    if (err) {
      writeJson(res, 404, { error: 'Not found' });
      return;
    }
    const ext = path.extname(fullPath);
    const type = ext === '.html' ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8';
    res.writeHead(200, { 'Content-Type': type });
    res.end(content);
  });
}

function markOfflineDevices(store, timeoutMs = 20000) {
  const now = Date.now();
  let changed = false;
  for (const [deviceId, device] of store.devices.entries()) {
    if (!device.lastSeen) continue;
    if (now - Date.parse(device.lastSeen) > timeoutMs && device.status !== 'offline') {
      store.devices.set(deviceId, { ...device, status: 'offline' });
      changed = true;
    }
  }
  if (changed) broadcast(store);
}

function createServer() {
  const store = createStore();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && url.pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        Connection: 'keep-alive',
        'Cache-Control': 'no-cache'
      });
      res.write('\n');
      store.sseClients.add(res);
      sendEvent(res, 'snapshot', snapshot(store));
      req.on('close', () => store.sseClients.delete(res));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/devices') {
      writeJson(res, 200, Array.from(store.devices.values()));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/logs') {
      writeJson(res, 200, store.actionLogs.slice(0, 100));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/heartbeat') {
      try {
        const body = await parseBody(req);
        const deviceId = String(body.deviceId || '').trim();
        if (!deviceId) return writeJson(res, 400, { error: 'deviceId is required' });

        const current = store.devices.get(deviceId) || { deviceId, firstSeen: new Date().toISOString() };
        const updated = {
          ...current,
          deviceId,
          name: body.name || current.name || `Device-${deviceId}`,
          platform: body.platform || current.platform || 'unknown',
          battery: Number.isFinite(body.battery) ? body.battery : current.battery,
          network: body.network || current.network || 'unknown',
          status: 'online',
          lastSeen: new Date().toISOString(),
          monitoringVisible: true
        };
        store.devices.set(deviceId, updated);
        broadcast(store);
        writeJson(res, 200, { ok: true, device: updated });
      } catch (error) {
        writeJson(res, 400, { error: error.message });
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/consent') {
      try {
        const body = await parseBody(req);
        const deviceId = String(body.deviceId || '').trim();
        const action = String(body.action || '').trim();
        if (!deviceId || !action || typeof body.allow !== 'boolean') {
          return writeJson(res, 400, { error: 'deviceId, action, allow(boolean) are required' });
        }
        if (!store.devices.has(deviceId)) {
          return writeJson(res, 404, { error: 'Device not found' });
        }

        const record = addLog(store, action, deviceId, body.allow, { source: 'dashboard-api' });
        const current = store.devices.get(deviceId);
        store.devices.set(deviceId, { ...current, lastConsent: record });
        broadcast(store);
        writeJson(res, 200, { ok: true, record });
      } catch (error) {
        writeJson(res, 400, { error: error.message });
      }
      return;
    }

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname.startsWith('/public/'))) {
      const reqPath = url.pathname === '/' ? '/' : url.pathname.replace('/public', '');
      serveStatic(reqPath, res);
      return;
    }

    writeJson(res, 404, { error: 'Not found' });
  });

  const interval = setInterval(() => markOfflineDevices(store), 5000);
  server.on('close', () => clearInterval(interval));

  return { server, store };
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const { server } = createServer();
  server.listen(port, () => {
    console.log(`Remote Monitor Demo running on http://localhost:${port}`);
  });
}

module.exports = { createServer, markOfflineDevices };
