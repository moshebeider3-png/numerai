import { useCallback, useEffect, useRef, useState } from 'react';
import type { NetworkModel } from '../engine/index.js';
import { parseModel } from '../engine/index.js';
import first from '../../examples/first-experiment.json' with { type: 'json' };
import xor from '../../examples/xor.json' with { type: 'json' };
import linear from '../../examples/linear-calculation.json' with { type: 'json' };
import { api, ApiError, isHostedBrowserMode, type ChatResponse, type StudioState } from './api.js';
import { Chat, type Message } from './Chat.js';
import { ModelEditor } from './ModelEditor.js';
import { Execution } from './Execution.js';
import { NetworkDiagram } from './NetworkDiagram.js';

const welcome: Message = { role: 'assistant', text: 'Welcome to NumerAI. Build a network, inspect its parameters, and follow the math.\n\nYour first experiment is ready: 2 inputs → 3 hidden neurons → 1 output. Try running it, or create your own.\n\nI use supported local commands. Type “help” to see what I understand.' };
const RESTORE_POINT_KEY = 'numerai-previous-model-v1';
const RESTORE_POINT_STORAGE_LIMIT = 1_500_000;
function download(model: NetworkModel) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(model, null, 2) + '\n'], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${model.name.replace(/[^a-z0-9_-]/gi, '-').slice(0, 80) || 'numerai-model'}.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function StudioApp() {
  const [state, setState] = useState<StudioState | null>(null);
  const [restorePoint, setRestorePoint] = useState<NetworkModel | null>(null);
  const [messages, setMessages] = useState<Message[]>([welcome]);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [restoreNotice, setRestoreNotice] = useState('');
  const [tab, setTab] = useState<'model' | 'execution'>('model');
  const [mobileTab, setMobileTab] = useState<'chat' | 'model' | 'execution'>('model');
  const upload = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const restorePointLoaded = useRef(false);
  useEffect(() => { let active = true; void api<StudioState>('/api/state').then(data => { if (active) setState(data); }, error => { if (active) setError(error.message); }); return () => { active = false; }; }, []);
  useEffect(() => {
    if (!state || restorePointLoaded.current) return;
    restorePointLoaded.current = true;
    try {
      const raw = localStorage.getItem(RESTORE_POINT_KEY);
      if (!raw) return;
      if (raw.length > RESTORE_POINT_STORAGE_LIMIT || raw.length * 2 > state.budget.memoryBytes / 4) throw new Error('Restore point exceeds the configured memory budget.');
      setRestorePoint(parseModel(JSON.parse(raw), state.budget));
    } catch {
      try { localStorage.removeItem(RESTORE_POINT_KEY); } catch { /* Keep the load notice if storage is unavailable. */ }
      setRestoreNotice('A previous model restore point could not be loaded. Saved model files are unaffected.');
    }
  }, [state]);
  const onDirty = useCallback((value: boolean) => setDirty(value), []);

  async function transact<T extends StudioState>(path: string, method: string, body: Record<string, unknown>): Promise<T | null> {
    if (!state || lock.current) return null;
    lock.current = true; setBusy(true); setError('');
    try {
      const data = await api<T>(path, method, { ...body, revision: state.revision });
      if (path === '/api/model' && method.toUpperCase() === 'PUT') {
        setRestorePoint(state.model);
        try {
          const snapshot = JSON.stringify(state.model);
          if (snapshot.length > RESTORE_POINT_STORAGE_LIMIT || snapshot.length * 2 > state.budget.memoryBytes / 4) throw new Error('Restore point is too large for browser storage.');
          localStorage.setItem(RESTORE_POINT_KEY, snapshot);
        } catch { setRestoreNotice(`Previous model “${state.model.name}” can be restored until this page is reloaded.`); }
      }
      setState({ model: data.model, execution: data.execution, revision: data.revision, budget: data.budget, requestLimitBytes: data.requestLimitBytes, modelDirectory: data.modelDirectory });
      return data;
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Request failed.');
      if (error instanceof ApiError && error.status === 409) {
        try { setState(await api<StudioState>('/api/state')); } catch { /* Keep the useful original error. */ }
      }
      return null;
    } finally { lock.current = false; setBusy(false); }
  }

  async function send(text: string) {
    if (busy || dirty || lock.current || !state) return;
    setMessages(current => [...current, { role: 'user', text }]);
    const data = await transact<ChatResponse>('/api/chat', 'POST', { text });
    if (data) {
      setMessages(current => [...current, { role: 'assistant', text: data.message }]);
      if (data.action === 'export') download(data.model);
      if (data.execution) { setTab('execution'); }
    } else setMessages(current => [...current, { role: 'assistant', text: 'The command failed. See the error above the workspace; the current model is still available.' }]);
  }

  async function importFile(file: File) {
    if (dirty || busy) return;
    try {
      if (file.size > (state?.requestLimitBytes ?? 0)) throw new Error(`Model file exceeds the configured request body budget (${((state?.requestLimitBytes ?? 0) / 1048576).toFixed(2)} MiB).`);
      const model = parseModel(JSON.parse(await file.text()), state?.budget);
      await transact('/api/model', 'PUT', { model });
    } catch (error) { setError(error instanceof Error ? error.message : 'Invalid model JSON.'); }
  }
  async function restorePreviousModel() {
    if (!restorePoint || busy || dirty) return;
    const previous = restorePoint;
    const result = await transact('/api/model', 'PUT', { model: previous });
    if (result) setRestoreNotice(`Restored the previous model: ${previous.name}.`);
  }
  const parameters = state?.model.layers.reduce((sum, layer) => sum + layer.biases.length + layer.weights.reduce((sum, row) => sum + row.length, 0), 0);
  return <div className={`app mobile-${mobileTab}`}>
    <header className="app-header"><div className="brand"><img src="/favicon.svg" alt="" /><span>Numer<span className="accent">AI</span></span><span className="version">STUDIO / 0.1</span></div><div className="header-right"><span className="connection"><i />{state ? isHostedBrowserMode ? 'Running in this browser' : 'Running locally' : 'Connecting…'}</span><span className="local-address">{window.location.host}</span></div></header>
    <div className="intro-bar"><div><span className="eyebrow">NEURAL NETWORKS, MADE VISIBLE</span><h1>A little less mystery.<br className="mobile-break" /> A lot more numbers.</h1></div><span className="intro-note">Build. Inspect. Execute.<br />This device. Your calculations.</span></div>
    <nav className="mobile-navigation" aria-label="Studio areas">{(['chat', 'model', 'execution'] as const).map(value => <button className={mobileTab === value ? 'active' : ''} key={value} onClick={() => { setMobileTab(value); if (value !== 'chat') setTab(value); }}>{value}</button>)}</nav>
    {!state ? <div className="loading-panel panel" role="status">{error || 'Starting your local studio…'}{error && <button className="secondary-button" onClick={() => window.location.reload()}>Reconnect</button>}</div> : <main className="studio-layout">
      <Chat messages={messages} onSend={send} busy={busy} dirty={dirty} disabled={busy || dirty} />
      <div className="workspace">
        {(restorePoint || restoreNotice) && <div className="model-restore-bar"><span>{restoreNotice || 'Restore point from before the latest model change'}</span>{restorePoint && <button className="secondary-button" type="button" disabled={busy || dirty} onClick={() => void restorePreviousModel()}>Restore “{restorePoint.name}”</button>}</div>}
        <div className="workspace-toolbar"><div className="workspace-tabs" role="tablist" aria-label="Workspace"><button role="tab" aria-selected={tab === 'model'} aria-controls="model-view" className={tab === 'model' ? 'active' : ''} onClick={() => { setTab('model'); setMobileTab('model'); }}>◈ Model</button><button role="tab" aria-selected={tab === 'execution'} aria-controls="execution-view" className={tab === 'execution' ? 'active' : ''} onClick={() => { setTab('execution'); setMobileTab('execution'); }}>▷ Execution</button></div><div className="file-actions"><button className="secondary-button" disabled={busy || dirty} onClick={() => upload.current?.click()}>↑ Import JSON</button><button className="secondary-button" disabled={busy} onClick={() => download(state.model)}>↓ Export JSON</button><input className="sr-only" ref={upload} type="file" accept=".json,application/json" aria-label="Import model JSON file" onChange={event => { const file = event.target.files?.[0]; if (file) void importFile(file); event.target.value = ''; }} /></div></div>
        {error && <div className="error-box workspace-error" role="alert"><div>{error}</div><button className="text-button" onClick={() => setError('')}>Dismiss</button></div>}
        <section className="architecture panel" aria-label="Network architecture"><div className="architecture-heading"><div><span className="eyebrow">LIVE ARCHITECTURE</span><h2>{state.model.name}</h2></div><div className="architecture-stats"><span><strong>{state.model.layers.length}</strong> layers</span><span><strong>{parameters}</strong> parameters</span></div></div><NetworkDiagram model={state.model} execution={state.execution} /><div className="diagram-footer"><span><i className="legend-dot positive" />Positive weight<i className="legend-dot negative" />Negative weight</span><span>Hover a connection to inspect its weight.</span></div></section>
        <div id="model-view" role="tabpanel" hidden={tab !== 'model'}><ModelEditor model={state.model} budget={state.budget} busy={busy} onDirty={onDirty} onApply={async model => !!await transact('/api/model', 'PUT', { model })} /><div className="examples-row"><span>Start with an example</span><select aria-label="Load example model" disabled={busy || dirty} value="" onChange={event => { const examples: Record<string, unknown> = { first, linear, xor }; if (event.target.value) void transact('/api/model', 'PUT', { model: parseModel(examples[event.target.value], state.budget) }); }}><option value="" disabled>Choose example…</option><option value="first">First experiment · 2 → 3 → 1</option><option value="linear">Linear · 2x + 3y + 1</option><option value="xor">Approximate XOR · 2 → 2 → 1</option></select></div></div>
        <div id="execution-view" role="tabpanel" hidden={tab !== 'execution'}><Execution model={state.model} trace={state.execution} disabled={busy || dirty} dirty={dirty} onRun={async inputs => { await transact('/api/execute', 'POST', { inputs }); }} /></div>
        <footer className="workspace-footer"><span>Budgets: {state.budget.maxParameters.toLocaleString()} parameters · {state.budget.memoryBytes / 1048576} MiB · {state.budget.executionTimeMs} ms. {isHostedBrowserMode ? 'Hosted browser defaults.' : 'Configure in the terminal.'}</span><span>Random weights are not trained intelligence.</span></footer>
      </div>
    </main>}
  </div>;
}
