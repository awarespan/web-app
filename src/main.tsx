import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { baseUrl, errorText, Gateway, readiness, type ApiModels, type Session } from './api';
import { useEvents, type LiveEvent } from './live';
import { useIncidentSync } from './incident-sync';
import { ResourceView, useResource } from './resource';
import './styles.css';

const sections = ['Overview', 'Incidents', 'Nodes', 'Settings', 'Diagnostics'] as const;
type Section = typeof sections[number];
type Incident = ApiModels['IncidentDto'];
type Node = ApiModels['NodeDto'];

const label = (value?: string) => value?.replaceAll('_', ' ').toLowerCase() || 'Unavailable';
const date = (value?: string) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : 'Unavailable';

function Header({ children }: { children?: React.ReactNode }) {
  return <header className="top"><div className="masthead">
    <div className="identity"><span className="mark" aria-hidden="true" /> AWARESPAN <span className="descriptor">Operator Console</span></div>
    {children}
  </div></header>;
}

function SignIn({ gateway, logoutError }: { gateway: Gateway; logoutError?: string }) {
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setPending(true);
    setError(undefined);
    try { await gateway.login(String(values.get('username')), String(values.get('password'))); }
    catch (failure) { setError(errorText(failure)); }
    finally { setPending(false); }
  }

  return <><Header /><main id="main" className="signin">
    <div><p className="eyebrow">Network operations</p><h1>Operator sign-in</h1>
      <p className="muted">Use your AWARESPAN operator account to access incidents, node telemetry and network settings.</p></div>
    <form onSubmit={submit} className="panel stack">
      <label>Username<input name="username" autoComplete="username" required /></label>
      <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
      {(error || logoutError) && <p role="alert" className="notice">{error || logoutError}</p>}
      <button className="primary" disabled={pending}>{pending ? 'Signing in…' : 'Sign in'}</button>
    </form>
  </main></>;
}

function IncidentList({ incidents, select }: { incidents: Incident[]; select: (id: string) => void }) {
  if (!incidents.length) return <p className="muted">No incidents returned.</p>;
  return <ul className="rows">{incidents.map((incident, index) =>
    <li key={incident.id ?? index}>
      <div><strong>{incident.threatDescription || label(incident.threatType)}</strong>
        <small>{incident.nodeName || incident.nodeId || 'Node unavailable'} · {date(incident.createdAt)}</small></div>
      <span className="tag">{label(incident.threatSeverity)}</span>
      <span className="tag">{label(incident.state)}</span>
      {incident.id && <button onClick={() => select(incident.id!)} aria-label={`View incident ${incident.id}`}>View</button>}
    </li>)}</ul>;
}

function EventList({ events }: { events: LiveEvent[] }) {
  return events.length ? <ul className="rows">{events.map(event => <li key={event.eventId}>
    <strong>{label(event.type)}</strong><small>{date(event.timestamp)}</small>
  </li>)}</ul> : <p className="muted">No events received in this session.</p>;
}

function Overview({ gateway, revision, events, select }: {
  gateway: Gateway; revision: number; events: LiveEvent[]; select: (id: string) => void;
}) {
  const health = useResource('health', revision, readiness);
  const dashboard = useResource('dashboard', revision, signal =>
    gateway.request((api, headers) => api.GET('/api/v1/dashboard', { signal, headers })));
  return <>
    <div className="heading"><p className="eyebrow">Network operations</p><h1>Overview</h1></div>
    <div className="health"><span>Gateway readiness</span>
      <ResourceView resource={health}>{status => <strong>{status}</strong>}</ResourceView>
    </div>
    <ResourceView resource={dashboard}>{data => <>
      <dl className="metrics">
        <div><dt>Registered nodes</dt><dd>{data.totalNodes ?? '—'}</dd></div>
        <div><dt>Online nodes</dt><dd>{data.onlineNodes ?? '—'}</dd></div>
        <div><dt>Active threats</dt><dd>{data.activeThreats ?? '—'}</dd></div>
      </dl>
      <section className="panel"><h2>Recent incidents</h2><IncidentList incidents={data.recentIncidents ?? []} select={select} /></section>
    </>}</ResourceView>
    <section className="panel"><h2>Recent events</h2><EventList events={events} /></section>
  </>;
}

function Evidence({ gateway, id, revision }: { gateway: Gateway; id: string; revision: number }) {
  const evidence = useResource(id, revision, signal => gateway.request((api, headers) =>
    api.GET('/api/v1/evidence/{incidentId}/image', {
      params: { path: { incidentId: id } }, headers, signal, parseAs: 'blob',
    })));
  const [image, setImage] = useState<string>();
  useEffect(() => {
    if (!evidence.data || !/^image\/(jpeg|png|webp|gif)$/.test(evidence.data.type)) {
      setImage(undefined);
      return;
    }
    const object = URL.createObjectURL(evidence.data);
    setImage(object);
    return () => URL.revokeObjectURL(object);
  }, [evidence.data]);
  return <ResourceView resource={evidence}>{() => image ? <img className="evidence" src={image} alt="Captured incident evidence" />
    : <p role="status">Image format unavailable.</p>}</ResourceView>;
}

function Detail({ gateway, id, revision, refresh, back }: {
  gateway: Gateway; id: string; revision: number; refresh: () => void; back: () => void;
}) {
  const detail = useResource(id, revision, signal =>
    gateway.request((api, headers) => api.GET('/api/v1/incidents/{id}', { signal, headers, params: { path: { id } } })));
  const history = useResource(id, revision, signal =>
    gateway.request((api, headers) => api.GET('/api/v1/incidents/{id}/events', { signal, headers, params: { path: { id } } })));
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();
  const [failure, setFailure] = useState<string>();
  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = new FormData(event.currentTarget);
    const label = String(input.get('label'));
    if (!['TRUE_POSITIVE','FALSE_POSITIVE','UNCERTAIN'].includes(label)) return;
    setPending(true);
    setFailure(undefined);
    setMessage(undefined);
    try {
      await gateway.request((api, headers) => api.POST('/api/v1/incidents/{id}/verify', {
        headers, params: { path: { id } }, body: { label, notes: String(input.get('notes') || '') },
      }));
      setMessage('Verification recorded.');
      refresh();
    } catch (error) { setFailure(errorText(error)); }
    finally { setPending(false); }
  }

  async function transition(action: 'escalate' | 'resolve') {
    setPending(true);
    setFailure(undefined);
    setMessage(undefined);
    try {
      await gateway.request((api, headers) => api.PUT(action === 'escalate'
        ? '/api/v1/incidents/{id}/escalate' : '/api/v1/incidents/{id}/resolve', {
        headers, params: { path: { id } },
      }));
      setMessage(action === 'escalate' ? 'Escalation recorded.' : 'Resolution recorded.');
      refresh();
    } catch (error) { setFailure(errorText(error)); }
    finally { setPending(false); }
  }

  return <><button onClick={back}>Back to incidents</button><h1>Incident detail</h1>
    <ResourceView resource={detail}>{incident => <>
      <section className="panel"><h2>{incident.threatDescription || label(incident.threatType)}</h2>
        <dl className="facts"><dt>Severity</dt><dd>{label(incident.threatSeverity)}</dd>
          <dt>State</dt><dd>{label(incident.state)}</dd><dt>Detected</dt><dd>{date(incident.createdAt)}</dd>
          <dt>Node</dt><dd>{incident.nodeName || incident.nodeId || 'Unavailable'}</dd></dl></section>
      <section className="panel"><h2>Evidence</h2>
        {incident.detail?.evidence?.some(item => item.imageUrl)
          ? <Evidence key={id} gateway={gateway} id={id} revision={revision} />
          : <p className="muted">No authenticated image evidence is available.</p>}
        <p className="muted">Video, audio and thumbnail playback are unavailable.</p>
      </section>
      <section className="panel"><h2>Verification</h2>
        {message && <p role="status">{message}</p>}
        {failure && <p role="alert" className="notice">{failure}</p>}
        {['PENDING_VERIFICATION', 'DETECTED'].includes(incident.state ?? '') && !detail.loading && !detail.error ? (
          <form onSubmit={verify} className="stack">
            <label>Decision<select name="label" required defaultValue="">
              <option value="" disabled>Choose an outcome</option><option value="TRUE_POSITIVE">True positive</option>
              <option value="FALSE_POSITIVE">False positive</option><option value="UNCERTAIN">Uncertain</option>
            </select></label>
            <label>Notes<textarea name="notes" rows={3} maxLength={2000} /></label>
            <button className="primary" disabled={pending}>Record verification</button>
          </form>
        ) : <p className="muted">Verification is available when the current state is pending verification.</p>}
        {!detail.loading && !detail.error && <div className="incident-actions">
          {['DETECTED', 'AUTONOMOUS_EVALUATION', 'PENDING_VERIFICATION', 'VERIFIED', 'DETERRENCE_ACTIVE'].includes(incident.state ?? '')
            && <button disabled={pending} onClick={() => void transition('escalate')}>Escalate incident</button>}
          {['AUTO_HANDLED', 'DETERRENCE_COMPLETED', 'REJECTED', 'ESCALATED'].includes(incident.state ?? '')
            && <button disabled={pending} onClick={() => void transition('resolve')}>Resolve incident</button>}
        </div>}
      </section>
    </>}</ResourceView>
    <section className="panel"><h2>Audit history</h2>
      <ResourceView resource={history}>{events => events.length ? <ul className="rows">{events.map((event, index) =>
        <li key={event.id ?? index}><div><strong>{label(event.eventType)}</strong>
          <small>{event.description}</small></div><small>{date(event.timestamp)}</small></li>
      )}</ul> : <p className="muted">No audit events returned.</p>}</ResourceView>
    </section></>;
}

function Incidents({ gateway, revision, select }: { gateway: Gateway; revision: number; select: (id: string) => void }) {
  const [page, setPage] = useState(0);
  const [state, setState] = useState('');
  const list = useResource(`incidents:${page}:${state}`, revision, signal =>
    gateway.request((api, headers) => api.GET('/api/v1/incidents', {
      signal, headers, params: { query: { page, size: 20, state: state || undefined } },
    })));
  return <><h1>Incidents</h1><section className="panel">
    <label className="filter">Verification state<select value={state} onChange={event => { setState(event.target.value); setPage(0); }}>
      <option value="">All states</option><option value="PENDING_VERIFICATION">Pending verification</option>
      <option value="VERIFIED">Verified</option><option value="REJECTED">Rejected</option>
      <option value="ESCALATED">Escalated</option><option value="RESOLVED">Resolved</option>
    </select></label>
    <ResourceView resource={list}>{data => <>
      <IncidentList incidents={data.content ?? []} select={select} />
      <div className="pager"><button disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page + 1}{data.totalPages ? ` of ${data.totalPages}` : ''}</span>
        <button disabled={page + 1 >= (data.totalPages ?? 0)} onClick={() => setPage(page + 1)}>Next</button></div>
    </>}</ResourceView>
  </section></>;
}

function NodeFacts({ node }: { node: Node }) {
  const heartbeat = node.lastHeartbeat ? Date.parse(node.lastHeartbeat) : NaN;
  const age = Number.isFinite(heartbeat) ? Math.max(0, Date.now() - heartbeat) : undefined;
  return <dl className="facts"><dt>Status</dt><dd>{label(node.status)}</dd>
    <dt>Heartbeat</dt><dd>{date(node.lastHeartbeat)}{age !== undefined && ` · ${Math.floor(age / 60000)} min ago`}{age !== undefined && age > 90_000 && ' · stale'}</dd>
    <dt>Battery</dt><dd>{node.batteryLevel === undefined ? 'Unavailable' : `${node.batteryLevel}%`}</dd>
    <dt>Location</dt><dd>{node.latitude == null || node.longitude == null ? 'Unavailable'
      : `${node.latitude.toFixed(5)}, ${node.longitude.toFixed(5)}`}</dd>
    <dt>Firmware</dt><dd>{node.firmwareVersion || 'Unavailable'}</dd>
  </dl>;
}

function NodeDetail({ gateway, id, revision }: { gateway: Gateway; id: string; revision: number }) {
  const node = useResource(id, revision, signal => gateway.request((api, headers) =>
    api.GET('/api/v1/nodes/{id}', { signal, headers, params: { path: { id } } })));
  return <section className="panel"><h2>Node details</h2>
    <ResourceView resource={node}>{data => <><h3>{data.name ?? data.id}</h3><NodeFacts node={data} /></>}</ResourceView>
  </section>;
}

function Nodes({ gateway, revision }: { gateway: Gateway; revision: number }) {
  const [selected, setSelected] = useState<string>();
  const nodes = useResource('nodes', revision, signal => gateway.request((api, headers) =>
    api.GET('/api/v1/nodes', { headers, signal })));
  return <><h1>Nodes</h1><section className="panel">
    <ResourceView resource={nodes}>{items => items.length ? <ul className="rows">{items.map((node, index) =>
      <li key={node.id ?? index}><div><strong>{node.name || node.id || 'Unnamed node'}</strong>
        <small>Heartbeat {date(node.lastHeartbeat)}</small></div><span className="tag">{label(node.status)}</span>
        {node.id && <button onClick={() => setSelected(node.id!)} aria-label={`View node ${node.id}`}>View</button>}</li>
    )}</ul> : <p className="muted">No nodes returned.</p>}</ResourceView>
  </section>{selected && <NodeDetail key={selected} gateway={gateway} id={selected} revision={revision} />}</>;
}

type Policy = ApiModels['AutopilotPolicyDto'];
function PolicyForm({ policy, save, disabled }: { policy: Policy; save: (policy: Policy) => void; disabled: boolean }) {
  const [threshold, setThreshold] = useState(policy.confidenceThreshold?.toString() ?? '');
  const [limit, setLimit] = useState(policy.requireMinimumConfidence ?? false);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save({ ...policy, confidenceThreshold: Number(threshold), requireMinimumConfidence: limit });
  }
  return <form onSubmit={submit} className="stack">
    <label className="check"><input type="checkbox" checked={limit} disabled={disabled} onChange={event => setLimit(event.target.checked)} />
      Require minimum confidence</label>
    <label>Confidence threshold (0.50–0.99)<input type="number" step="0.01" min="0.5" max="0.99" required
      value={threshold} disabled={disabled} onChange={event => setThreshold(event.target.value)} /></label>
    <button className="primary" disabled={disabled}>Save confidence settings</button>
  </form>;
}

function PolicySettings({ gateway, id, revision, refresh, admin }: {
  gateway: Gateway; id: string; revision: number; refresh: () => void; admin: boolean;
}) {
  const [message, setMessage] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const [saving, setSaving] = useState(false);
  const policy = useResource(id, revision, signal => gateway.request((api, headers) =>
    api.GET('/api/v1/autopilot/policy', { headers, signal, params: { query: { nodeId: id } } })));
  async function save(body: Policy) {
    setSaving(true);
    setMessage(undefined);
    setFailure(undefined);
    try {
      await gateway.request((api, headers) => api.PUT('/api/v1/autopilot/policy', { headers, params: { query: { nodeId: id } }, body }));
      setMessage('Settings saved to the gateway.');
      refresh();
    } catch (error) { setFailure(errorText(error)); }
    finally { setSaving(false); }
  }
  return <section className="panel"><h2>Node policy</h2>
    {message && <p role="status">{message}</p>}{failure && <p role="alert" className="notice">{failure}</p>}
    <ResourceView resource={policy}>{data => <>
      <dl className="facts"><dt>Policy</dt><dd>{data.enabled === undefined ? 'Unavailable' : data.enabled ? 'Enabled' : 'Disabled'}</dd>
        <dt>Sync state</dt><dd>{label(data.syncState)}</dd><dt>Policy timestamp</dt><dd>{date(data.lastSyncTimestamp)}</dd>
        <dt>Configured threat types</dt><dd>{data.allowedThreatTypes?.map(label).join(', ') || 'Unavailable'}</dd>
      </dl>
      <p className="muted">Policy changes are stored by the gateway. Node application remains pending until confirmed.</p>
      <PolicyForm key={`${data.confidenceThreshold}:${data.requireMinimumConfidence}`}
        policy={data} save={save} disabled={!admin || saving || !!policy.error || policy.loading} />
      {!admin && <p className="muted">An administrator can edit this policy.</p>}
    </>}</ResourceView>
  </section>;
}

function Settings({ gateway, revision, refresh, session }: {
  gateway: Gateway; revision: number; refresh: () => void; session: Session;
}) {
  const [nodeId, setNodeId] = useState('');
  const nodes = useResource('settings-nodes', revision, signal => gateway.request((api, headers) =>
    api.GET('/api/v1/nodes', { headers, signal })));
  return <><h1>Settings</h1><section className="panel"><h2>Detection capabilities</h2>
    <dl className="facts"><dt>Person</dt><dd>Presence and supported weapon classes. Aggression and other human threats are under research.</dd>
      <dt>Animal</dt><dd>Dog presence. Observable threat behavior, reviewed non-threat behavior and abstention are under research.</dd>
      <dt>Other threats</dt><dd>Fire, thermal, audio and combined inference are unavailable in production.</dd></dl>
  </section><ResourceView resource={nodes}>{items =>
    <label className="filter">Select node<select value={nodeId} onChange={event => setNodeId(event.target.value)}>
      <option value="">Choose a node</option>{items.filter(node => node.id).map(node =>
        <option key={node.id} value={node.id}>{node.name || node.id}</option>)}
    </select></label>}
  </ResourceView>{nodeId && <PolicySettings key={nodeId} id={nodeId} gateway={gateway}
    revision={revision} refresh={refresh} admin={session.role === 'ADMIN'} />}</>;
}

function Diagnostics({ gateway, revision, stream, incidentSync }: {
  gateway: Gateway;
  revision: number;
  stream: ReturnType<typeof useEvents>;
  incidentSync: ReturnType<typeof useIncidentSync>;
}) {
  const health = useResource('diagnostic-readiness', revision, readiness);
  const access = useResource('diagnostic-access', revision, signal => gateway.request((api, headers) =>
    api.GET('/api/v1/dashboard', { headers, signal })));
  return <><h1>Diagnostics</h1><section className="panel"><h2>Connection checks</h2>
    <dl className="facts"><dt>Gateway</dt><dd>{new URL(baseUrl).hostname}</dd><dt>Readiness</dt>
      <dd><ResourceView resource={health}>{status => status}</ResourceView></dd>
      <dt>Authenticated API</dt><dd><ResourceView resource={access}>{() => 'Available'}</ResourceView></dd>
      <dt>Event stream</dt><dd>{stream.status}</dd>
      <dt>Incident cursor recovery</dt><dd>{incidentSync.status}</dd>
      <dt>Last incident sync</dt><dd>{incidentSync.lastSyncedAt ? date(new Date(incidentSync.lastSyncedAt).toISOString()) : 'Not yet synchronized'}</dd>
    </dl>
    {incidentSync.error && <p role="alert" className="notice">Incident recovery: {incidentSync.error}</p>}
    </section>
    <section className="panel"><h2>Events received</h2><EventList events={stream.events} /></section>
  </>;
}

function Console({ gateway, session, logout }: { gateway: Gateway; session: Session; logout: () => void }) {
  const [section, setSection] = useState<Section>('Overview');
  const [incident, setIncident] = useState<string>();
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  const stream = useEvents(gateway, session, refresh);
  const incidentSync = useIncidentSync(gateway, revision);
  useEffect(() => {
    const interval = window.setInterval(refresh, 30_000);
    window.addEventListener('online', refresh);
    return () => { window.clearInterval(interval); window.removeEventListener('online', refresh); };
  }, [refresh]);
  function go(page: Section) { setSection(page); setIncident(undefined); }
  function select(id: string) { setSection('Incidents'); setIncident(id); }

  return <><Header><div className="session"><span role="status"><span className={`status-dot ${stream.status === 'Live' ? 'online' : ''}`} />{stream.status}</span>
    <button onClick={logout}>Sign out</button></div></Header>
    <div className="navigation"><nav aria-label="Operator console">
      {sections.map(page => <button key={page} aria-current={section === page ? 'page' : undefined}
        onClick={() => go(page)}>{page}</button>)}
    </nav><button className="refresh" onClick={refresh}>Refresh</button></div>
    <main id="main" className="console">
      {section === 'Overview' && <Overview gateway={gateway} revision={revision} events={stream.events} select={select} />}
      {section === 'Incidents' && (incident ? <Detail key={incident} id={incident} gateway={gateway} revision={revision}
        refresh={refresh} back={() => setIncident(undefined)} /> : <Incidents gateway={gateway} revision={revision} select={select} />)}
      {section === 'Nodes' && <Nodes gateway={gateway} revision={revision} />}
      {section === 'Settings' && <Settings gateway={gateway} revision={revision} refresh={refresh} session={session} />}
      {section === 'Diagnostics' && <Diagnostics gateway={gateway} revision={revision} stream={stream} incidentSync={incidentSync} />}
    </main></>;
}

function App() {
  const [session, setSession] = useState<Session>();
  const [logoutError, setLogoutError] = useState<string>();
  const [gateway] = useState(() => new Gateway(setSession));
  function logout() {
    setLogoutError(undefined);
    void gateway.logout().catch(() => setLogoutError('Signed out here. The gateway could not confirm session revocation.'));
  }
  return <><a className="skip" href="#main">Skip to content</a>
    {session ? <Console gateway={gateway} session={session} logout={logout} />
      : <SignIn gateway={gateway} logoutError={logoutError} />}</>;
}

createRoot(document.getElementById('root')!).render(<App />);
