import { useEffect, useRef, useState, type RefObject } from 'react';
import { ACTIVATIONS, ENTRY_SIZES, SIMPLE_INPUT_SIZE, digitsForEntrySize, layerEntryProgress, modelFromDigitLayers, parseModel, preflightArchitecture, requireCompleteLayer, type Activation, type DigitLayer, type ExecutionTrace, type NetworkModel } from '../engine/index.js';
import { api, ApiError, isHostedBrowserMode, type StudioState } from './api.js';
import type { SavedModel, SavedModelSummary } from '../server/storage.js';
import { StudioApp } from './App.js';
import { DRAFT_KEY, validateBuilderDraft, type BuilderDraft } from './draft.js';
import { NetworkChat } from './NetworkChat.js';
import { LevelsPage } from './LevelsPage.js';
import { LEVEL_CHALLENGES } from './levels.js';

const RESTORE_POINT_KEY = 'numerai-previous-model-v1';
const RESTORE_POINT_STORAGE_LIMIT = 1_500_000;
const LEVEL_PROGRESS_KEY = 'numerai-level-progress-v1';

function readCompletedLevels(): string[] {
  try {
    const raw = localStorage.getItem(LEVEL_PROGRESS_KEY);
    if (!raw || raw.length > 10_000) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !('version' in parsed) || parsed.version !== 1 || !('completed' in parsed) || !Array.isArray(parsed.completed)) return [];
    const validIds = new Set(LEVEL_CHALLENGES.map(challenge => challenge.id));
    return [...new Set(parsed.completed.filter((id): id is string => typeof id === 'string' && validIds.has(id)))];
  } catch { return []; }
}

function SizeSelect({ value, onChange, disabled, label = 'Number size' }: { value: number; onChange: (value: number) => void; disabled: boolean; label?: string }) {
  return <label>{label}<select value={value} disabled={disabled} onChange={event => onChange(Number(event.target.value))}>{ENTRY_SIZES.map(size => <option key={size} value={size}>{`${size} (${digitsForEntrySize(size)} ${digitsForEntrySize(size) === 1 ? 'digit' : 'digits'})`}</option>)}</select></label>;
}

function FractionalField({ digits, width, onChange, onEnter, disabled, label, inputRef }: { digits: string; width: number; onChange: (digits: string) => void; onEnter: () => void; disabled: boolean; label: string; inputRef: RefObject<HTMLInputElement | null> }) {
  const partial = digits.slice(Math.floor(digits.length / width) * width);
  useEffect(() => { inputRef.current?.focus(); }, []);
  const prefix = digits.slice(0, Math.floor(digits.length / width) * width);
  return <div className="simple-number-field"><span aria-hidden="true">0.</span><input ref={inputRef} aria-label={label} autoComplete="off" spellCheck={false} inputMode="numeric" placeholder={'0'.repeat(width)} value={partial} disabled={disabled} onChange={event => onChange(prefix + event.target.value)} onPaste={event => { event.preventDefault(); onChange(digits + event.clipboardData.getData('text').trim()); }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); onEnter(); } else if (event.key === 'Backspace' && !partial && digits) { event.preventDefault(); onChange(digits.slice(0, -1)); } }} /><span className="simple-digit-count">{partial.length}/{width}</span></div>;
}

export function App() {
  if (new URLSearchParams(window.location.search).has('studio')) return <StudioApp />;
  return <SimpleStudio />;
}

function SimpleStudio() {
  const [state, setState] = useState<StudioState | null>(null);
  const [restorePoint, setRestorePoint] = useState<NetworkModel | null>(null);
  const [tab, setTab] = useState<'create' | 'chat' | 'levels' | 'saved'>('create');
  const [activeChallengeId, setActiveChallengeId] = useState<string | null>(null);
  const [completedLevels, setCompletedLevels] = useState<string[]>(readCompletedLevels);
  const [size, setSize] = useState(8);
  const [sessionSize, setSessionSize] = useState(8);
  const [name, setName] = useState('My network');
  const [started, setStarted] = useState(false);
  const [inputSize, setInputSize] = useState<number | null>(null);
  const [layers, setLayers] = useState<DigitLayer[]>([]);
  const [digits, setDigits] = useState('');
  const [activation, setActivation] = useState<Activation>('relu');
  const [saved, setSaved] = useState<SavedModelSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const lock = useRef(false);
  const digitInputRef = useRef<HTMLInputElement>(null);
  const restored = useRef(false);
  const restorePointLoaded = useRef(false);
  const draftWarning = useRef(false);
  const width = digitsForEntrySize(sessionSize);
  const existingSizes = inputSize === null ? [] : [inputSize];
  for (const layer of layers) existingSizes.push(requireCompleteLayer(layer.digits, width, existingSizes[existingSizes.length - 1]));
  const previous = existingSizes[existingSizes.length - 1] ?? 1;
  const collectingFirstWeights = inputSize === null;
  const firstWeightCount = Math.floor(digits.length / width);
  const progress = collectingFirstWeights
    ? { numbers: firstWeightCount, completedNeurons: 0, position: firstWeightCount, partialDigits: digits.length % width, nextNeuron: 1, nextField: firstWeightCount < SIMPLE_INPUT_SIZE ? `Weight ${firstWeightCount + 1} of ${SIMPLE_INPUT_SIZE}` : 'Bias', complete: false }
    : layerEntryProgress(digits, width, previous);
  const canSave = progress.complete || (!digits && layers.length > 0);

  async function refreshSaved() {
    try { const data = await api<{ models: SavedModelSummary[] }>('/api/models'); setSaved(data.models); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not read local models.'); }
  }
  useEffect(() => { void api<StudioState>('/api/state').then(setState, error => setError(error.message)); void refreshSaved(); }, []);
  useEffect(() => {
    try { localStorage.setItem(LEVEL_PROGRESS_KEY, JSON.stringify({ version: 1, completed: completedLevels })); }
    catch { /* Level progress remains available for this page session. */ }
  }, [completedLevels]);
  useEffect(() => {
    if (!state || restorePointLoaded.current) return;
    restorePointLoaded.current = true;
    try {
      const raw = localStorage.getItem(RESTORE_POINT_KEY);
      if (!raw) return;
      if (raw.length > RESTORE_POINT_STORAGE_LIMIT || raw.length * 2 > state.budget.memoryBytes / 4) throw new Error('Restore point exceeds the configured memory budget.');
      setRestorePoint(parseModel(JSON.parse(raw), state.budget));
    } catch {
      try { localStorage.removeItem(RESTORE_POINT_KEY); } catch { /* Keep the load error visible if storage is unavailable. */ }
      setNotice('A previous model restore point could not be loaded with the current settings. Saved models are unaffected.');
    }
  }, [state]);
  useEffect(() => {
    if (!state || restored.current) return;
    restored.current = true;
    try {
      const text = localStorage.getItem(DRAFT_KEY);
      if (!text) return;
      if (text.length * 2 > state.budget.memoryBytes / 4) throw new Error('Draft is larger than the current memory budget.');
      const draft = validateBuilderDraft(JSON.parse(text), state.budget);
      const restoredInputSize = draft.inputSize ?? (draft.digits.length >= SIMPLE_INPUT_SIZE * digitsForEntrySize(draft.size) ? SIMPLE_INPUT_SIZE : null);
      setName(draft.name); setInputSize(restoredInputSize); setSessionSize(draft.size); setSize(draft.size); setLayers(draft.layers); setDigits(draft.digits); setActivation(draft.activation); setStarted(true); setNotice('Restored your unfinished model from this browser.');
    } catch { setNotice('An unfinished draft could not be restored with the current settings. Your saved model files are unaffected.'); }
  }, [state]);
  useEffect(() => {
    if (!state || !restored.current) return;
    const persist = () => {
      try {
        if (!started) { localStorage.removeItem(DRAFT_KEY); return; }
        const draft: BuilderDraft = { version: 1, name, inputSize, size: sessionSize, layers, digits, activation };
        localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
      } catch { if (!draftWarning.current) { draftWarning.current = true; setNotice('Browser draft recovery is unavailable. You can still export complete models as JSON.'); } }
    };
    const timeout = window.setTimeout(persist, 300);
    window.addEventListener('pagehide', persist);
    return () => { window.clearTimeout(timeout); window.removeEventListener('pagehide', persist); };
  }, [state, started, name, inputSize, sessionSize, layers, digits, activation]);

  async function mutate<T extends StudioState>(path: string, method: string, body: Record<string, unknown>, rethrow = false): Promise<T | null> {
    if (!state || lock.current) {
      if (rethrow) throw new Error(!state ? 'NumerAI is still starting. Try again in a moment.' : 'Another model request is running. Wait for it to finish, then retry.');
      return null;
    }
    lock.current = true; setBusy(true); setError('');
    try {
      const data = await api<T>(path, method, { ...body, revision: body.revision ?? state.revision });
      if (path === '/api/model' && method.toUpperCase() === 'PUT') {
        setRestorePoint(state.model);
        try {
          const snapshot = JSON.stringify(state.model);
          if (snapshot.length > RESTORE_POINT_STORAGE_LIMIT || snapshot.length * 2 > state.budget.memoryBytes / 4) throw new Error('Restore point is too large for browser storage.');
          localStorage.setItem(RESTORE_POINT_KEY, snapshot);
        } catch { setNotice(`Previous model “${state.model.name}” can be restored until this page is reloaded.`); }
      }
      setState(data); return data;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Request failed.';
      setError(message);
      if (error instanceof ApiError && error.status === 409) {
        try { setState(await api<StudioState>('/api/state')); } catch { /* Preserve the original useful error and unfinished draft. */ }
      }
      if (rethrow) throw error instanceof Error ? error : new Error(message);
      return null;
    }
    finally { lock.current = false; setBusy(false); }
  }
  function start() {
    if (!state) return;
    try {
      if (!name.trim() || name.length > 100) throw new Error('Give your model a name.');
      preflightArchitecture([SIMPLE_INPUT_SIZE, 1], state.budget);
      setInputSize(null); setSessionSize(size); setLayers([]); setDigits(''); setActivation('relu'); setStarted(true); setError(''); setNotice('');
    } catch (error) { setError(error instanceof Error ? error.message : 'Invalid setup.'); }
  }
  function updateDigits(next: string) {
    if (!state) return;
    try {
      if (!/^\d*$/.test(next)) throw new Error('Type digits 0–9 only. The 0. prefix is provided.');
      const firstWeightsComplete = collectingFirstWeights && next.length >= SIMPLE_INPUT_SIZE * width;
      const inputCount = collectingFirstWeights ? SIMPLE_INPUT_SIZE : previous;
      const sizes = collectingFirstWeights ? [SIMPLE_INPUT_SIZE] : existingSizes;
      if (collectingFirstWeights && !firstWeightsComplete) {
        const potentialInputs = Math.max(1, Math.ceil(next.length / width));
        preflightArchitecture([potentialInputs, 1], state.budget);
      } else {
        const nextProgress = layerEntryProgress(next, width, inputCount);
        const neurons = Math.max(1, Math.ceil((nextProgress.numbers + (nextProgress.partialDigits ? 1 : 0)) / (inputCount + 1)));
        preflightArchitecture([...sizes, neurons], state.budget);
      }
      if (next.length * 2 > state.budget.memoryBytes / 4) throw new Error('Digit entry exceeds the configured memory budget.');
      if (firstWeightsComplete) setInputSize(SIMPLE_INPUT_SIZE);
      setDigits(next); setError('');
    } catch (error) { setError(error instanceof Error ? error.message : 'Invalid digits.'); }
  }
  function nextLayer() {
    if (!state || busy) return;
    if (inputSize === null) {
      if (digits.length % width) { setError(`Complete the current number: ${width} digits are required.`); return; }
      if (firstWeightCount !== SIMPLE_INPUT_SIZE) { setError(`Enter exactly ${SIMPLE_INPUT_SIZE} weights before continuing.`); return; }
      setError('Complete the first neuron’s four weights to move automatically to its bias.'); return;
    }
    try {
      const neurons = requireCompleteLayer(digits, width, previous);
      preflightArchitecture([...existingSizes, neurons, 1], state.budget);
      setLayers(current => [...current, { digits, activation }]); setDigits(''); setActivation('relu'); setError('');
    } catch (error) { setError(error instanceof Error ? error.message : 'Complete every neuron before continuing.'); }
  }
  async function saveModel() {
    if (!state || busy || !canSave) return;
    try {
      const completed = digits ? [...layers, { digits, activation }] : layers;
      if (inputSize === null) throw new Error('Complete the first neuron weights and bias to set the model input count.');
      const model = modelFromDigitLayers(inputSize, completed, width, name.trim(), state.budget);
      const updated = await mutate<StudioState>('/api/model', 'PUT', { model });
      if (!updated) return;
      const data = await mutate<StudioState & { saved: SavedModel }>('/api/models', 'POST', { revision: updated.revision, entrySize: sessionSize });
      if (!data) return;
      setNotice(`Saved “${model.name}” ${isHostedBrowserMode ? 'in this browser on this device' : 'on your computer'}.`); setTab('chat'); setStarted(false); setLayers([]); setDigits(''); await refreshSaved();
    } catch (error) { setError(error instanceof Error ? error.message : 'Model could not be saved.'); }
  }
  async function load(id: string) {
    if (busy) return;
    try {
      const data = await api<SavedModel>(`/api/models/${id}`);
      if (await mutate('/api/model', 'PUT', { model: data.model })) { setTab('chat'); setNotice(`Loaded “${data.name}”.`); }
    } catch (error) { setError(error instanceof Error ? error.message : 'Could not load model.'); }
  }
  async function restorePreviousModel() {
    if (!restorePoint || busy) return;
    const previous = restorePoint;
    try {
      if (await mutate('/api/model', 'PUT', { model: previous })) {
        setNotice(`Restored the previous model: ${previous.name}.`);
        setTab('chat');
      }
    } catch (error) { setError(error instanceof Error ? error.message : 'The previous model could not be restored.'); }
  }
  function markLevelComplete(challengeId: string) {
    setCompletedLevels(current => current.includes(challengeId) ? current : [...current, challengeId]);
  }
  const completedValues = Math.floor(digits.length / width);
  const previewStart = Math.max(0, completedValues - 8);
  const validSetup = !!name.trim();
  return <div className="simple-app">
    <header className="simple-header"><a href="/" className="brand"><img src="/favicon.svg" alt="" />Numer<span className="accent">AI</span></a><span className="connection"><i />{isHostedBrowserMode ? 'Runs on this device' : 'Local only'}</span></header>
    <main className={`simple-main${tab === 'levels' ? ' levels-main' : ''}`}><div className="simple-intro"><h1>{tab === 'chat' ? <>Message your network.<br /><span className="accent">See every calculation.</span></> : tab === 'levels' ? <>Practice with<br /><span className="accent">real challenges.</span></> : tab === 'saved' ? <>Your saved<br /><span className="accent">networks.</span></> : <>Make a network.<br /><span className="accent">Just type numbers.</span></>}</h1><p>{tab === 'chat' ? 'Send English through your model, then expand any reply to inspect the numbers.' : tab === 'levels' ? 'Turn short prompts into exact replies, one level at a time.' : tab === 'saved' ? 'Load a local model to continue.' : 'Start with four inputs. Weights, then bias.'}</p></div>
      <nav className="simple-nav" aria-label="Main"><button className={tab === 'create' ? 'active' : ''} onClick={() => setTab('create')}>Create</button><button className={tab === 'chat' ? 'active' : ''} onClick={() => setTab('chat')}>Chat</button><button className={tab === 'levels' ? 'active' : ''} onClick={() => setTab('levels')}>Levels <span>{completedLevels.length}/{LEVEL_CHALLENGES.length}</span></button><button className={tab === 'saved' ? 'active' : ''} onClick={() => { setTab('saved'); void refreshSaved(); }}>Saved models <span>{saved.length}</span></button></nav>
      {restorePoint && <div className="model-restore-bar"><span>Restore point from before the latest model change</span><button className="secondary-button" type="button" disabled={busy} onClick={() => void restorePreviousModel()}>Restore “{restorePoint.name}”</button></div>}
      {error && <div className="error-box" role="alert">{error}</div>}{notice && <div className="simple-notice" role="status">{notice}</div>}
      {!state ? <div className="simple-card">{isHostedBrowserMode ? 'Starting NumerAI in this browser…' : 'Connecting to the local server…'}{error && <button className="primary-button simple-start" onClick={() => window.location.reload()}>Reconnect</button>}</div> : <>
        {tab === 'create' && <section className="simple-card" aria-label="Number builder">
          {!started ? <><h2>Set up once</h2><div className="simple-setup"><label>Model name<input aria-label="Model name" value={name} maxLength={100} onChange={event => setName(event.target.value)} /></label><SizeSelect value={size} onChange={setSize} disabled={busy} /></div><p className="simple-help">Choose the number size before typing. {size} means {digitsForEntrySize(size)} {digitsForEntrySize(size) === 1 ? 'digit' : 'digits'} per number. The simple builder starts with {SIMPLE_INPUT_SIZE} inputs, so the first neuron needs {SIMPLE_INPUT_SIZE} weights, then its bias. Later neurons get one weight per input from the previous layer, then their bias. Layer sizes grow as you enter neurons and are limited by the configured resource budget, not a fixed neuron count. Longer messages run in {SIMPLE_INPUT_SIZE}-token windows. We add <span className="mono">0.</span> for you.</p><button className="primary-button simple-start" disabled={busy || !validSetup} onClick={start}>Start typing →</button></> : <>
            <div className="simple-layer-heading"><div><span className="eyebrow">LAYER {layers.length + 1}</span><h2>Neuron {progress.nextNeuron}</h2></div><label>Activation<select aria-label="Layer activation" value={activation} disabled={busy} onChange={event => setActivation(event.target.value as Activation)}>{ACTIVATIONS.map(value => <option key={value} value={value}>{value === 'relu' ? 'ReLU' : value}</option>)}</select></label></div>
            <div className="simple-position"><strong>{progress.nextField}</strong><span>{sessionSize} · {width} digits per number</span></div>
            <FractionalField digits={digits} width={width} onChange={updateDigits} onEnter={nextLayer} disabled={busy} label="Weight and bias digits" inputRef={digitInputRef} />
            <p className="simple-help">{collectingFirstWeights ? `Neuron 1: enter ${SIMPLE_INPUT_SIZE} weights, then its bias. After the fourth complete number, the prompt switches to Bias automatically; the next number starts Neuron 2.` : `Neuron ${progress.nextNeuron}: enter ${previous} weights, then its bias. Each ${width}-digit group advances automatically; after the bias, entry starts the next neuron.`}</p>
            {completedValues > 0 && <div className="simple-value-preview">{Array.from({ length: Math.min(8, completedValues) }, (_, offset) => { const i = previewStart + offset; const position = collectingFirstWeights ? -1 : i % (previous + 1); const neuron = collectingFirstWeights ? 1 : Math.floor(i / (previous + 1)) + 1; const isBias = !collectingFirstWeights && position === previous; return <div key={i} className={isBias ? 'bias' : ''}><span>n{neuron} · {isBias ? 'bias' : `w${collectingFirstWeights ? i + 1 : position + 1}`}</span><strong className="mono">0.{digits.slice(i * width, (i + 1) * width)}</strong></div>; })}{completedValues > 8 && <small>Showing the latest 8 of {completedValues} numbers.</small>}</div>}
            <div className={`simple-completion ${progress.complete ? 'ready' : ''}`}>{collectingFirstWeights ? `Enter weight ${firstWeightCount + 1} of ${SIMPLE_INPUT_SIZE}.` : progress.complete ? `${progress.completedNeurons} complete ${progress.completedNeurons === 1 ? 'neuron' : 'neurons'}. Add another, press Enter for a new layer, or save.` : `Complete ${progress.nextField.toLowerCase()} to continue.`}</div>
            <div className="simple-builder-actions"><button className="secondary-button" disabled={busy || !progress.complete} onClick={nextLayer}>New layer <kbd>Enter</kbd></button><button className="primary-button" disabled={busy || !canSave} onClick={() => void saveModel()}>{!digits && layers.length ? 'Save completed layers' : isHostedBrowserMode ? 'Save model in this browser' : 'Save model locally'}</button></div>
            {layers.length > 0 && <div className="simple-layer-summary">{layers.slice(-8).map((layer, offset) => { const i = Math.max(0, layers.length - 8) + offset; return <span key={i}>Layer {i + 1} · {existingSizes[i + 1]} neurons · {layer.activation} ✓</span>; })}{layers.length > 8 && <span>Latest 8 of {layers.length} completed layers.</span>}</div>}
            <button className="text-button simple-reset" disabled={busy} onClick={() => { setStarted(false); setLayers([]); setDigits(''); setError(''); }}>Start a new model</button>
          </>}
        </section>}
        <div className="chat-tab-content" hidden={tab !== 'chat'}><NetworkChat state={state} busy={busy} activeChallengeId={activeChallengeId} onActiveChallengeChange={setActiveChallengeId} onBrowseLevels={() => setTab('levels')} onChallengeComplete={markLevelComplete} execute={async chunks => {
          const result = await mutate<StudioState & { batchExecution: ExecutionTrace[] }>('/api/execute-batch', 'POST', { chunks }, true);
          if (!result) throw new Error('NumerAI did not return calculation results. Retry this message.');
          return result;
        }} /></div>
        {tab === 'levels' && <LevelsPage completedIds={completedLevels} activeChallengeId={activeChallengeId} onStart={challengeId => { setActiveChallengeId(challengeId); setTab('chat'); }} />}
        {tab === 'saved' && <section className="simple-card" aria-label="Saved models"><h2>{isHostedBrowserMode ? 'Saved on this device' : 'On your computer'}</h2><p className="simple-help">{isHostedBrowserMode ? 'Models stay in this browser on this device. Use Export JSON to move them to another device.' : 'Models are JSON files that stay saved when you close NumerAI.'}</p>{saved.length ? <div className="simple-saved-list">{saved.map(model => <div key={model.id}><div><strong>{model.name}</strong><span>{new Date(model.savedAt).toLocaleString()}</span></div><button className="secondary-button" disabled={busy} onClick={() => void load(model.id)}>Load →</button></div>)}</div> : <div className="simple-empty">Your saved models will appear here.</div>}<details className="simple-save-location"><summary>Save location</summary><span className="mono">{state.modelDirectory}</span></details></section>}
      </>}
      <footer className="simple-footer"><span>Calculations run in this browser.</span><a href="/?studio=1">Open inspector & chat ↗</a></footer>
    </main>
  </div>;
}
