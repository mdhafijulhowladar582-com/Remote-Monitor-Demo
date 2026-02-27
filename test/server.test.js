const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

async function postJson(port, path, body) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  return { status: response.status, json: await response.json() };
}

test('heartbeat creates a device and consent writes an audit log', async (t) => {
  const { server } = createServer();
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;

  t.after(() => server.close());

  const hb = await postJson(port, '/api/heartbeat', {
    deviceId: 'd1',
    name: 'Phone',
    platform: 'android',
    battery: 90,
    network: 'wifi'
  });
  assert.equal(hb.status, 200);
  assert.equal(hb.json.ok, true);

  const consent = await postJson(port, '/api/consent', {
    deviceId: 'd1',
    action: 'screenshot',
    allow: true
  });
  assert.equal(consent.status, 200);
  assert.equal(consent.json.record.action, 'screenshot');

  const devicesRes = await fetch(`http://127.0.0.1:${port}/api/devices`);
  const devices = await devicesRes.json();
  assert.equal(devices.length, 1);
  assert.equal(devices[0].deviceId, 'd1');

  const logsRes = await fetch(`http://127.0.0.1:${port}/api/logs`);
  const logs = await logsRes.json();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].allowed, true);
});
