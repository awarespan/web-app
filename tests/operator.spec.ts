import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const origin = 'http://127.0.0.1:4180';
const incident = { id: 'fixture-incident', nodeId: 'fixture-node', threatSeverity: 'LOW',
  threatDescription: 'Isolated fixture observation', createdAt: '2026-12-22T08:00:00Z' };
const node = { id: 'fixture-node', name: 'Fixture node', status: 'ONLINE',
  lastHeartbeat: '2026-12-22T08:00:00Z', latitude: 12.12345, longitude: 77.12345 };

async function installFixture(page: Page) {
  let state = 'PENDING_VERIFICATION';
  let outage = 0;
  let socket: WebSocketRoute | undefined;
  let token = 'fixture-access';
  let refreshes = 0;
  const connections: string[] = [];
  const syncCalls: string[] = [];
  await page.routeWebSocket(/\/ws\/events$/, ws => {
    socket = ws;
    connections.push(ws.url());
  });
  await page.route(`${origin}/**`, async route => {
    const request = route.request();
    const method = request.method();
    const url = new URL(request.url());
    const path = url.pathname;
    const auth = request.headers().authorization;
    const cors = {
      'access-control-allow-origin': 'http://127.0.0.1:4173',
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-allow-methods': 'GET, POST, PUT, OPTIONS',
    };
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const json = (body: unknown, status = 200) => route.fulfill({ json: body, status, headers: cors });
    const session = () => ({ token, refreshToken: `fixture-refresh-${refreshes}`, expiresIn: 600,
      username: 'operator', userId: 'fixture-user', role: 'ADMIN' });
    if (path === '/api/v1/auth/login') return json(session());
    if (path === '/api/v1/auth/refresh') {
      expect(request.postDataJSON()).toEqual({ refreshToken: `fixture-refresh-${refreshes}` });
      refreshes += 1;
      token = 'fixture-rotated';
      return json(session());
    }
    if (path === '/api/v1/auth/logout') {
      expect(request.postDataJSON()).toEqual({ refreshToken: `fixture-refresh-${refreshes}` });
      return route.fulfill({ status: 204, headers: cors });
    }
    if (path === '/actuator/health/readiness') return json({ status: outage >= 500 ? 'DOWN' : 'UP' }, outage >= 500 ? 503 : 200);
    if (auth !== `Bearer ${token}`) return json({}, 401);

    if (path === '/api/v1/dashboard') {
      if (outage) return json({}, outage);
      return json({ totalNodes: 1, onlineNodes: 1, activeThreats: 1, recentIncidents: [{ ...incident, state }] });
    }
    if (path === '/api/v1/incidents/sync') {
      const cursor = url.searchParams.get('cursor');
      syncCalls.push(cursor ?? 'bootstrap');
      if (!cursor) return json({ items: [{ ...incident, state }], nextCursor: 'fixture-cursor-0', hasMore: false });
      if (cursor === 'fixture-cursor-0') return json({ items: [{ ...incident, state }], nextCursor: 'fixture-cursor-1', hasMore: true });
      if (cursor === 'fixture-cursor-1') return json({ items: [{ ...incident, state }], nextCursor: 'fixture-cursor-2', hasMore: false });
      return json({ items: [], nextCursor: cursor, hasMore: false });
    }
    if (path === '/api/v1/incidents') return json({ content: [{ ...incident, state }], totalPages: 1 });
    if (path === '/api/v1/incidents/fixture-incident') return json({ ...incident, state, detail: { evidence: [] } });
    if (path === '/api/v1/incidents/fixture-incident/events') return json(state === 'ESCALATED'
      ? [{ id: 'fixture-audit', eventType: 'INCIDENT_VERIFIED', description: 'Uncertain review recorded' }] : []);
    if (path === '/api/v1/incidents/fixture-incident/resolve') {
      state = 'RESOLVED';
      socket?.send(JSON.stringify({ eventId: 'fixture-resolve', type: 'INCIDENT_UPDATED', payload: { ...incident, state } }));
      return json({ ...incident, state });
    }
    if (path === '/api/v1/incidents/fixture-incident/verify') {
      expect(request.postDataJSON()).toEqual({ label: 'UNCERTAIN', notes: 'Fixture only' });
      state = 'ESCALATED';
      socket?.send(JSON.stringify({ eventId: 'fixture-stream', type: 'INCIDENT_UPDATED', payload: { ...incident, state } }));
      return json({ ...incident, state });
    }
    if (path === '/api/v1/nodes') return json([node]);
    if (path === '/api/v1/nodes/fixture-node') return json(node);
    if (path === '/api/v1/autopilot/policy') {
      if (method === 'PUT') {
        expect(request.postDataJSON()).toMatchObject({ confidenceThreshold: 0.8, syncState: 'PENDING' });
      }
      return json({ enabled: false, syncState: 'PENDING', confidenceThreshold: 0.65 });
    }
    return json({}, 404);
  });
  return {
    failWith(status: number) { outage = status; },
    invalidateAccess() { token = 'fixture-rotated'; },
    disconnect() { socket?.close(); },
    connections,
    syncCalls,
  };
}

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('Username').fill('operator');
  await page.getByLabel('Password').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await expect(page.getByText('Registered nodes')).toBeVisible();
}

for (const width of [360, 390, 768, 1280, 1440]) {
  test(`keyboard and responsive layout at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await installFixture(page);
    await page.goto('/');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await signIn(page);
    await expect(page.getByText('Live', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBeTruthy();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}

test('reviews an incident and refreshes node, settings and event data', async ({ page }) => {
  const fixture = await installFixture(page);
  await signIn(page);
  await page.getByRole('button', { name: 'View incident fixture-incident' }).click();
  await page.getByLabel('Decision').selectOption('UNCERTAIN');
  await page.getByLabel('Notes').fill('Fixture only');
  await page.getByRole('button', { name: 'Record verification' }).click();
  await expect(page.getByText('Uncertain review recorded')).toBeVisible();
  await expect(page.getByText('escalated', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Resolve incident' }).click();
  await expect(page.getByText('resolved', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Diagnostics' }).click();
  await expect(page.getByText('incident updated', { exact: true })).toHaveCount(2);
  fixture.disconnect();
  await expect.poll(() => fixture.connections.length).toBeGreaterThan(1);
  await page.getByRole('button', { name: 'Nodes', exact: true }).click();
  await page.getByRole('button', { name: 'View node fixture-node' }).click();
  await expect(page.getByText('12.12345, 77.12345')).toBeVisible();
  await expect(page.getByText(/· stale/)).toBeVisible();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Select node').selectOption('fixture-node');
  await page.getByLabel('Confidence threshold (0.50–0.99)').fill('0.8');
  await page.getByRole('button', { name: 'Save confidence settings' }).click();
  await expect(page.getByText('Settings saved to the gateway.')).toBeVisible();
});


test('bootstraps an incident high-water cursor and consumes later update pages', async ({ page }) => {
  const fixture = await installFixture(page);
  await signIn(page);
  await expect.poll(() => fixture.syncCalls).toContain('bootstrap');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect.poll(() => fixture.syncCalls).toContain('fixture-cursor-0');
  await expect.poll(() => fixture.syncCalls).toContain('fixture-cursor-1');

  await page.getByRole('button', { name: 'Incidents', exact: true }).click();
  await expect(page.getByRole('button', { name: 'View incident fixture-incident' })).toBeVisible();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect.poll(() => fixture.syncCalls).toContain('fixture-cursor-2');

  await page.getByRole('button', { name: 'Diagnostics', exact: true }).click();
  await expect(page.getByText('Incident cursor recovery')).toBeVisible();
  await expect(page.getByText('Current', { exact: true })).toBeVisible();
});

test('rotates the session and shows cache only for transient failures', async ({ page }) => {
  const fixture = await installFixture(page);
  await signIn(page);
  fixture.invalidateAccess();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByText('Registered nodes')).toBeVisible();
  fixture.failWith(503);
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Cached from');
  await expect(page.getByText('Registered nodes')).toBeVisible();
  fixture.failWith(403);
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Your account cannot access');
  await expect(page.getByText('Registered nodes')).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Operator sign-in' })).toBeVisible();
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
});
