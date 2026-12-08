import { useEffect, useRef, useState, type RefObject } from 'react';
import { ACTIVATIONS, ENTRY_SIZES, SIMPLE_INPUT_SIZE, SIMPLE_MAX_HIDDEN_NEURONS, TextDecoder as NumeraiTextDecoder, TextEncoder as NumeraiTextEncoder, TEXT_CODEC_FORMAT, TEXT_VOCABULARY_VERSION, chunkInputSequence, digitsForEntrySize, layerEntryProgress, modelFromDigitLayers, parseTokenIdSequence, preflightArchitecture, requireCompleteLayer, roundTokenOutputs, type ChunkedInput, type Activation, type DigitLayer, type ExecutionTrace } from '../engine/index.js';
import { api, ApiError, isHostedBrowserMode, type StudioState } from './api.js';
import type { SavedModel, SavedModelSummary } from '../server/storage.js';
import { StudioApp } from './App.js';
import { TraceLayer } from './Execution.js';
import { displayNumber } from './format.js';
import { DRAFT_KEY, validateBuilderDraft, type BuilderDraft } from './draft.js';

const textEncoder = new NumeraiTextEncoder();
const textDecoder = new NumeraiTextDecoder();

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
  const [tab, setTab] = useState<'create' | 'codec' | 'saved'>('create');
  const [size, setSize] = useState(8);
  const [sessionSize, setSessionSize] = useState(8);
  const [name, setName] = useState('My network');
  const [started, setStarted] = useState(false);
  const [inputSize, setInputSize] = useState<number | null>(null);
  const [layers, setLayers] = useState<DigitLayer[]>([]);
  const [digits, setDigits] = useState('');
  const [activation, setActivation] = useState<Activation>('relu');
  const [saved, setSaved] = useState<SavedModelSummary[]>([]);
  const [textToEncode, setTextToEncode] = useState('');
  const [encodedTokenIds, setEncodedTokenIds] = useState<number[] | null>(null);
  const [idsToDecode, setIdsToDecode] = useState('');
  const [decodedText, setDecodedText] = useState<string | null>(null);
  const [networkDecodedText, setNetworkDecodedText] = useState<string | null>(null);
  const [roundedOutputIds, setRoundedOutputIds] = useState<number[] | null>(null);
  const [networkDecodeError, setNetworkDecodeError] = useState('');
  const [chunkedInput, setChunkedInput] = useState<ChunkedInput | null>(null);
  const [pipelineTraces, setPipelineTraces] = useState<ExecutionTrace[] | null>(null);
  const [traceChunkPage, setTraceChunkPage] = useState(0);
  const [traceLayerPage, setTraceLayerPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const lock = useRef(false);
  const digitInputRef = useRef<HTMLInputElement>(null);
  const restored = useRef(false);
  const draftWarning = useRef(false);
  const width = digitsForEntrySize(sessionSize);
  const existingSizes = inputSize === null ? [] : [inputSize];
  for (const layer of layers) existingSizes.push(requireCompleteLayer(layer.digits, width, existingSizes[existingSizes.length - 1]));
  const previous = existingSizes[existingSizes.length - 1] ?? 1;
  const collectingFirstWeights = inputSize === null;
  const firstWeightCount = Math.floor(digits.length / width);
  const progress = collectingFirstWeights
    ? { numbers: firstWeightCount, completedNeurons: 0, position: firstWeightCount, partialDigits: digits.length % width, nextNeuron: 1, nextField: firstWeightCount < SIMPLE_INPUT_SIZE ? `Weight ${firstWeightCount + 1} of ${SIMPLE_INPUT_SIZE}` : 'Finish weights to enter bias', complete: false }
    : layerEntryProgress(digits, width, previous);
  const canSave = progress.complete || (!digits && layers.length > 0);

  async function refreshSaved() {
    try { const data = await api<{ models: SavedModelSummary[] }>('/api/models'); setSaved(data.models); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not read local models.'); }
  }
  useEffect(() => { void api<StudioState>('/api/state').then(setState, error => setError(error.message)); void refreshSaved(); }, []);
  useEffect(() => { setTraceChunkPage(0); setTraceLayerPage(0); }, [pipelineTraces]);
  useEffect(() => {
    if (!state || restored.current) return;
    restored.current = true;
    try {
      const text = localStorage.getItem(DRAFT_KEY);
      if (!text) return;
      if (text.length * 2 > state.budget.memoryBytes / 4) throw new Error('Draft is larger than the current memory budget.');
      const draft = validateBuilderDraft(JSON.parse(text), state.budget);
      setName(draft.name); setInputSize(draft.inputSize); setSessionSize(draft.size); setSize(draft.size); setLayers(draft.layers); setDigits(draft.digits); setActivation(draft.activation); setStarted(true); setNotice('Restored your unfinished model from this browser.');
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

  async function mutate<T extends StudioState>(path: string, method: string, body: Record<string, unknown>): Promise<T | null> {
    if (!state || lock.current) return null;
    lock.current = true; setBusy(true); setError('');
    try {
      const data = await api<T>(path, method, { ...body, revision: body.revision ?? state.revision });
      setState(data); return data;
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Request failed.');
      if (error instanceof ApiError && error.status === 409) {
        try { setState(await api<StudioState>('/api/state')); } catch { /* Preserve the original useful error and unfinished draft. */ }
      }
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
      if (collectingFirstWeights) {
        if (!/^\d*$/.test(next)) throw new Error('Type digits 0–9 only. The 0. prefix is provided.');
        const potentialInputs = Math.max(1, Math.ceil(next.length / width));
        if (potentialInputs > SIMPLE_INPUT_SIZE) throw new Error(`The simple builder uses exactly ${SIMPLE_INPUT_SIZE} input weights before the first bias.`);
        preflightArchitecture([potentialInputs, 1], state.budget);
      } else {
        const nextProgress = layerEntryProgress(next, width, previous);
        const neurons = Math.max(1, Math.ceil((nextProgress.numbers + (nextProgress.partialDigits ? 1 : 0)) / (previous + 1)));
        preflightArchitecture([...existingSizes, neurons], state.budget);
      }
      if (next.length * 2 > state.budget.memoryBytes / 4) throw new Error('Digit entry exceeds the configured memory budget.');
      setDigits(next); setError('');
    } catch (error) { setError(error instanceof Error ? error.message : 'Invalid digits.'); }
  }
  function finishFirstNeuronWeights() {
    if (!state || busy || !collectingFirstWeights) return;
    try {
      if (digits.length % width) throw new Error(`Complete the current number: ${width} digits are required.`);
      if (firstWeightCount !== SIMPLE_INPUT_SIZE) throw new Error(`Enter exactly ${SIMPLE_INPUT_SIZE} weights before continuing.`);
      preflightArchitecture([SIMPLE_INPUT_SIZE, 1], state.budget);
      setInputSize(SIMPLE_INPUT_SIZE); setError(''); digitInputRef.current?.focus();
    } catch (error) { setError(error instanceof Error ? error.message : 'Finish the first neuron weights before continuing.'); }
  }
  function nextLayer() {
    if (!state || busy) return;
    if (inputSize === null) {
      if (digits.length % width) { setError(`Complete the current number: ${width} digits are required.`); return; }
      if (firstWeightCount !== SIMPLE_INPUT_SIZE) { setError(`Enter exactly ${SIMPLE_INPUT_SIZE} weights before continuing.`); return; }
      setError('Click Finish weights, then enter the first neuron’s bias.'); return;
    }
    try {
      const neurons = requireCompleteLayer(digits, width, previous);
      if (neurons > SIMPLE_MAX_HIDDEN_NEURONS) throw new Error(`A layer followed by another layer can have at most ${SIMPLE_MAX_HIDDEN_NEURONS} neurons. Save a wider layer as the final output layer.`);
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
      setNotice(`Saved “${model.name}” ${isHostedBrowserMode ? 'in this browser on this device' : 'on your computer'}.`); setTab('codec'); setStarted(false); setLayers([]); setDigits(''); await refreshSaved();
    } catch (error) { setError(error instanceof Error ? error.message : 'Model could not be saved.'); }
  }
  function encodeText() {
    try {
      const ids = textEncoder.encode(textToEncode);
      setEncodedTokenIds(ids); setIdsToDecode(JSON.stringify(ids)); setDecodedText(null); setNetworkDecodedText(null); setRoundedOutputIds(null); setNetworkDecodeError(''); setChunkedInput(null); setPipelineTraces(null); setError('');
      setNotice(`Encoded ${textToEncode.length} UTF-16 code units as ${ids.length} vocabulary token IDs.`);
    } catch (error) { setError(error instanceof Error ? error.message : 'Text could not be encoded.'); }
  }
  function decodeIds() {
    try {
      const decoded = textDecoder.decode(parseTokenIdSequence(idsToDecode));
      setDecodedText(decoded); setError(''); setNotice('Decoded the token IDs without changing their order or spacing.');
    } catch (error) { setDecodedText(null); setError(error instanceof Error ? error.message : 'Token IDs could not be decoded.'); }
  }
  async function copyIds() {
    if (!encodedTokenIds) return;
    await copyText(encodedTokenIds.join(', '), 'numerical token sequence');
  }
  async function copyText(text: string, label: string) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable.');
      await navigator.clipboard.writeText(text); setNotice(`Copied the ${label}.`);
    } catch { setError(`Clipboard access is unavailable. You can still select and copy the ${label}.`); }
  }
  function exportIds() {
    if (!encodedTokenIds) return;
    const payload = { format: TEXT_CODEC_FORMAT, vocabularyVersion: TEXT_VOCABULARY_VERSION, ids: encodedTokenIds };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2) + '\n'], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'numerai-token-ids.json'; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function runFullFlow() {
    if (!state || busy || lock.current) return;
    setError(''); setNotice(''); setPipelineTraces(null); setNetworkDecodedText(null); setRoundedOutputIds(null); setNetworkDecodeError(''); setChunkedInput(null);
    if (textToEncode.length * 24 > state.budget.memoryBytes) {
      setEncodedTokenIds(null); setError('This message is too large for the current memory budget.'); return;
    }
    let ids: number[];
    try { ids = textEncoder.encode(textToEncode); }
    catch (error) { setEncodedTokenIds(null); setError(error instanceof Error ? error.message : 'Text could not be encoded.'); return; }
    setEncodedTokenIds(ids); setIdsToDecode(JSON.stringify(ids)); setDecodedText(null);
    let chunks: ChunkedInput;
    try { chunks = chunkInputSequence(ids, state.model.inputSize, state.budget); }
    catch (error) { setError(error instanceof Error ? error.message : 'Text could not be divided into model-sized inputs.'); return; }
    setChunkedInput(chunks);
    const result = await mutate<StudioState & { batchExecution: ExecutionTrace[] }>('/api/execute-batch', 'POST', { chunks: chunks.chunks.map(chunk => chunk.values) });
    if (result?.batchExecution) {
      setPipelineTraces(result.batchExecution);
      const outputs = result.batchExecution.flatMap(trace => trace.outputs);
      try {
        const outputIds = roundTokenOutputs(outputs);
        setRoundedOutputIds(outputIds);
        setNetworkDecodedText(textDecoder.decode(outputIds));
        setNotice('Rounded network outputs to the nearest token IDs and decoded the English result.');
      } catch (error) {
        setNetworkDecodedText(null);
        setNetworkDecodeError(error instanceof Error ? error.message : 'The network output is not a valid token-ID sequence.');
      }
    }
  }
  function updateTextToEncode(value: string) {
    setTextToEncode(value); setEncodedTokenIds(null); setDecodedText(null); setPipelineTraces(null); setNetworkDecodedText(null); setRoundedOutputIds(null); setNetworkDecodeError(''); setChunkedInput(null); setError(''); setNotice('');
  }
  async function load(id: string) {
    if (busy) return;
    try {
      const data = await api<SavedModel>(`/api/models/${id}`);
      if (await mutate('/api/model', 'PUT', { model: data.model })) { setTab('codec'); setNotice(`Loaded “${data.name}”.`); }
    } catch (error) { setError(error instanceof Error ? error.message : 'Could not load model.'); }
  }
  const completedValues = Math.floor(digits.length / width);
  const previewStart = Math.max(0, completedValues - 8);
  const pipelineOutputs = pipelineTraces?.flatMap(trace => trace.outputs) ?? [];
  const visibleChunkStart = traceChunkPage * 4;
  const visibleChunks = chunkedInput?.chunks.slice(visibleChunkStart, visibleChunkStart + 4) ?? [];
  const validSetup = !!name.trim();
  return <div className="simple-app">
    <header className="simple-header"><a href="/" className="brand"><img src="/favicon.svg" alt="" />Numer<span className="accent">AI</span></a><span className="connection"><i />{isHostedBrowserMode ? 'Runs on this device' : 'Local only'}</span></header>
    <main className="simple-main"><div className="simple-intro"><h1>Make a network.<br /><span className="accent">Just type numbers.</span></h1><p>Start with four inputs. Weights, then bias.</p></div>
      <nav className="simple-nav" aria-label="Main"><button className={tab === 'create' ? 'active' : ''} onClick={() => setTab('create')}>Create</button><button className={tab === 'codec' ? 'active' : ''} onClick={() => setTab('codec')}>Text codec</button><button className={tab === 'saved' ? 'active' : ''} onClick={() => { setTab('saved'); void refreshSaved(); }}>Saved models <span>{saved.length}</span></button></nav>
      {error && <div className="error-box" role="alert">{error}</div>}{notice && <div className="simple-notice" role="status">{notice}</div>}
      {!state ? <div className="simple-card">{isHostedBrowserMode ? 'Starting NumerAI in this browser…' : 'Connecting to the local server…'}{error && <button className="primary-button simple-start" onClick={() => window.location.reload()}>Reconnect</button>}</div> : <>
        {tab === 'create' && <section className="simple-card" aria-label="Number builder">
          {!started ? <><h2>Set up once</h2><div className="simple-setup"><label>Model name<input aria-label="Model name" value={name} maxLength={100} onChange={event => setName(event.target.value)} /></label><SizeSelect value={size} onChange={setSize} disabled={busy} /></div><p className="simple-help">Choose the number size before typing. {size} means {digitsForEntrySize(size)} {digitsForEntrySize(size) === 1 ? 'digit' : 'digits'} per number. The simple builder starts with {SIMPLE_INPUT_SIZE} inputs, so the first neuron needs {SIMPLE_INPUT_SIZE} weights, then its bias. Later neurons get one weight per input from the previous layer, then their bias. Layers followed by another layer can have up to {SIMPLE_MAX_HIDDEN_NEURONS} neurons; a final output layer can be wider. Longer messages run in {SIMPLE_INPUT_SIZE}-token windows. We add <span className="mono">0.</span> for you.</p><button className="primary-button simple-start" disabled={busy || !validSetup} onClick={start}>Start typing →</button></> : <>
            <div className="simple-layer-heading"><div><span className="eyebrow">LAYER {layers.length + 1}</span><h2>Neuron {progress.nextNeuron}</h2></div><label>Activation<select aria-label="Layer activation" value={activation} disabled={busy} onChange={event => setActivation(event.target.value as Activation)}>{ACTIVATIONS.map(value => <option key={value} value={value}>{value === 'relu' ? 'ReLU' : value}</option>)}</select></label></div>
            <div className="simple-position"><strong>{progress.nextField}</strong><span>{sessionSize} · {width} digits per number</span></div>
            <FractionalField digits={digits} width={width} onChange={updateDigits} onEnter={nextLayer} disabled={busy} label="Weight and bias digits" inputRef={digitInputRef} />
            <p className="simple-help">{collectingFirstWeights ? `Type exactly ${SIMPLE_INPUT_SIZE} complete weights for this neuron's inputs. Every ${width} digits completes one number; then click Finish weights to enter its bias.` : `Type digits only. Every ${width} digits completes one number. Enter all ${previous} ${previous === 1 ? 'weight' : 'weights'} for this neuron, then its bias; the next neuron's weights follow.`}</p>
            {collectingFirstWeights && <button className="secondary-button simple-finish-weights" disabled={busy || firstWeightCount !== SIMPLE_INPUT_SIZE || digits.length % width !== 0} onClick={finishFirstNeuronWeights}>Finish weights · enter bias</button>}
            {completedValues > 0 && <div className="simple-value-preview">{Array.from({ length: Math.min(8, completedValues) }, (_, offset) => { const i = previewStart + offset; const position = collectingFirstWeights ? -1 : i % (previous + 1); const neuron = collectingFirstWeights ? 1 : Math.floor(i / (previous + 1)) + 1; const isBias = !collectingFirstWeights && position === previous; return <div key={i} className={isBias ? 'bias' : ''}><span>n{neuron} · {isBias ? 'bias' : `w${collectingFirstWeights ? i + 1 : position + 1}`}</span><strong className="mono">0.{digits.slice(i * width, (i + 1) * width)}</strong></div>; })}{completedValues > 8 && <small>Showing the latest 8 of {completedValues} numbers.</small>}</div>}
            <div className={`simple-completion ${progress.complete ? 'ready' : ''}`}>{collectingFirstWeights ? firstWeightCount === SIMPLE_INPUT_SIZE ? `${SIMPLE_INPUT_SIZE} input weights entered. Finish weights, then enter the bias.` : `Enter weight ${firstWeightCount + 1} of ${SIMPLE_INPUT_SIZE}.` : progress.complete ? `${progress.completedNeurons} complete ${progress.completedNeurons === 1 ? 'neuron' : 'neurons'}. Add another, press Enter for a new layer, or save.` : `Finish ${progress.nextField.toLowerCase()} and the neuron’s bias to continue.`}</div>
            <div className="simple-builder-actions"><button className="secondary-button" disabled={busy || !progress.complete} onClick={nextLayer}>New layer <kbd>Enter</kbd></button><button className="primary-button" disabled={busy || !canSave} onClick={() => void saveModel()}>{!digits && layers.length ? 'Save completed layers' : isHostedBrowserMode ? 'Save model in this browser' : 'Save model locally'}</button></div>
            {layers.length > 0 && <div className="simple-layer-summary">{layers.slice(-8).map((layer, offset) => { const i = Math.max(0, layers.length - 8) + offset; return <span key={i}>Layer {i + 1} · {existingSizes[i + 1]} neurons · {layer.activation} ✓</span>; })}{layers.length > 8 && <span>Latest 8 of {layers.length} completed layers.</span>}</div>}
            <button className="text-button simple-reset" disabled={busy} onClick={() => { setStarted(false); setLayers([]); setDigits(''); setError(''); }}>Start a new model</button>
          </>}
        </section>}
        {tab === 'codec' && <section className="simple-card" aria-label="English text and numerical token codec">
          <div className="simple-layer-heading"><div><span className="eyebrow">REVERSIBLE VOCABULARY CODEC · VERSION {TEXT_VOCABULARY_VERSION}</span><h2>Send English through your network</h2></div><span className="tiny-badge">NO LLM</span></div>
          <p className="simple-help">Type a message and run the whole path once: NumerAI encodes it, executes your active network, then decodes the values your network produced. The calculation trace is available below.</p>
          <div className="codec-panel codec-full-flow"><label htmlFor="codec-source">Your message</label><textarea id="codec-source" rows={5} value={textToEncode} onChange={event => updateTextToEncode(event.target.value)} placeholder="Type an English message…" /><button className="primary-button" disabled={busy} onClick={() => void runFullFlow()}>Run full flow with {state.model.name}</button>
            <p className="codec-count">Active network: {state.model.inputSize} inputs · {state.model.layers.length} {state.model.layers.length === 1 ? 'layer' : 'layers'}</p>
          </div>
          {encodedTokenIds !== null && <section className="codec-flow-results" aria-label="Full flow results">
            <div className="codec-result-step"><span className="codec-step-label">1 · ENCODED INPUT</span><p>{encodedTokenIds.length} vocabulary IDs · {TEXT_VOCABULARY_VERSION}</p><textarea className="codec-numbers" aria-label="Encoded token IDs" readOnly rows={3} value={encodedTokenIds.join(', ')} /><div className="codec-actions"><button className="secondary-button" onClick={() => void copyIds()}>Copy IDs</button><button className="secondary-button" onClick={exportIds}>Export JSON</button></div></div>
            {chunkedInput && <div className="codec-input-adaptation" role="status"><span className="codec-step-label">MODEL-SIZED WINDOWS · {chunkedInput.originalSize} IDS → {chunkedInput.chunks.length} × {chunkedInput.inputSize} INPUTS</span><p>All tokens are processed in order across independent windows. {chunkedInput.paddingCount ? `Added ${chunkedInput.paddingCount} trailing zeros to complete the final short window${chunkedInput.chunks.length > 1 ? 's' : ''}.` : 'No padding was needed.'}</p></div>}
            {pipelineTraces && <>
              <div className="codec-result-step"><span className="codec-step-label">2 · NETWORK OUTPUT</span><p className="simple-help">These are the actual values calculated by {state.model.name} across {pipelineTraces.length} {pipelineTraces.length === 1 ? 'window' : 'windows'}.</p><textarea className="codec-numbers" aria-label="Network output numbers" readOnly rows={3} value={pipelineOutputs.map(value => String(value)).join(', ')} /><div className="simple-output-values">{pipelineOutputs.slice(0, 16).map((value, i) => <strong className="mono" key={i} title={String(value)}>{displayNumber(value)}</strong>)}</div>{pipelineOutputs.length > 16 && <p className="simple-help">Showing the first 16 of {pipelineOutputs.length} output values.</p>}</div>
              <div className="codec-result-step"><span className="codec-step-label">3 · ROUNDED TOKEN IDs</span><p className="simple-help">Each raw network value is rounded to the nearest whole number before decoding.</p>{roundedOutputIds !== null ? <><textarea className="codec-numbers" aria-label="Rounded output token IDs" readOnly rows={3} value={roundedOutputIds.join(', ')} /><button className="secondary-button" onClick={() => void copyText(roundedOutputIds.join(', '), 'rounded output token IDs')}>Copy rounded IDs</button></> : <p className="codec-decode-error" role="status">{networkDecodeError || 'Network outputs could not be rounded to safe token IDs.'}</p>}</div>
              <div className="codec-result-step"><span className="codec-step-label">4 · ENGLISH OUTPUT</span>{networkDecodedText !== null ? <div className="network-decoded"><pre aria-label="Decoded network text">{networkDecodedText}</pre><button className="secondary-button" onClick={() => void copyText(networkDecodedText, 'decoded network text')}>Copy English output</button></div> : <p className="codec-decode-error" role="status">{networkDecodeError || 'Rounded outputs must match NumerAI vocabulary IDs or character fallback IDs.'}</p>}</div>
              <details className="codec-trace-details"><summary>Expand to inspect the full calculation</summary>
                <section className="codec-calculation" aria-label="Neural network calculation step">
                  <div className="codec-step-heading"><span>NETWORK CALCULATION</span><strong>{state.model.name}</strong></div>
                  <p className="simple-help">Every row shows the real weight × input products, weighted sum, bias addition, and activation result for each model-sized window.</p>
                  {chunkedInput && chunkedInput.chunks.length > 4 && <div className="pagination"><span>Windows {visibleChunkStart + 1}–{Math.min(visibleChunkStart + 4, chunkedInput.chunks.length)} of {chunkedInput.chunks.length}</span><button disabled={traceChunkPage === 0} onClick={() => setTraceChunkPage(page => page - 1)}>Previous windows</button><button disabled={visibleChunkStart + 4 >= chunkedInput.chunks.length} onClick={() => setTraceChunkPage(page => page + 1)}>Next windows</button></div>}
                  {visibleChunks.map(chunk => { const trace = pipelineTraces[chunk.index]; return <details className="codec-window-trace" key={chunk.index} open={chunk.index === visibleChunkStart}><summary>Window {chunk.index + 1} · {chunk.start === chunk.end ? 'empty message' : `token positions ${chunk.start + 1}–${chunk.end}`}{chunk.paddingCount ? ` · ${chunk.paddingCount} padded zeros` : ''}</summary><p className="codec-input-vector mono">Values sent into the network: [{chunk.values.map(value => displayNumber(value)).join(', ')}]</p><div className="trace-title"><h3>Calculation by layer</h3><span className="subtle">{trace.layers.length} layers · full precision retained in the engine</span></div>{trace.layers.length > 12 && <div className="pagination"><span>Layers {traceLayerPage * 12 + 1}–{Math.min((traceLayerPage + 1) * 12, trace.layers.length)} of {trace.layers.length}</span><button disabled={traceLayerPage === 0} onClick={() => setTraceLayerPage(page => page - 1)}>Previous layers</button><button disabled={(traceLayerPage + 1) * 12 >= trace.layers.length} onClick={() => setTraceLayerPage(page => page + 1)}>Next layers</button></div>}{trace.layers.slice(traceLayerPage * 12, (traceLayerPage + 1) * 12).map(layer => <TraceLayer key={layer.index} layer={layer} last={layer.index === trace.layers.length - 1} />)}</details>; })}
                </section>
              </details>
            </>}
          </section>}
          <details className="codec-standalone"><summary>Standalone encode or decode tools</summary><div className="codec-grid">
            <div className="codec-panel"><span className="codec-step-label">ENCODE ONLY</span><h3>English → token IDs</h3><button className="secondary-button" onClick={encodeText}>Encode text → IDs</button></div>
            <div className="codec-panel"><span className="codec-step-label">DECODE ONLY</span><h3>Token IDs → English</h3><label htmlFor="codec-ids">Paste IDs, or a NumerAI token JSON export</label><textarea id="codec-ids" rows={5} value={idsToDecode} onChange={event => setIdsToDecode(event.target.value)} placeholder="For example: 140, 1, 2, 3" /><button className="primary-button" onClick={decodeIds}>Decode IDs → text</button>{decodedText !== null && <><label htmlFor="codec-decoded">Decoded text</label><textarea id="codec-decoded" rows={6} readOnly value={decodedText} /><button className="secondary-button" onClick={() => void copyText(decodedText, 'decoded text')}>Copy text</button></>}</div>
          </div></details>
          <p className="codec-note">Token IDs are identifiers, not learned embeddings. This reversible codec does not understand or generate language. The full flow rounds numerical outputs to whole-number token IDs; those IDs must still exist in the vocabulary to decode.</p>
        </section>}
        {tab === 'saved' && <section className="simple-card" aria-label="Saved models"><h2>{isHostedBrowserMode ? 'Saved on this device' : 'On your computer'}</h2><p className="simple-help">{isHostedBrowserMode ? 'Models stay in this browser on this device. Use Export JSON to move them to another device.' : 'Models are JSON files that stay saved when you close NumerAI.'}</p>{saved.length ? <div className="simple-saved-list">{saved.map(model => <div key={model.id}><div><strong>{model.name}</strong><span>{new Date(model.savedAt).toLocaleString()}</span></div><button className="secondary-button" disabled={busy} onClick={() => void load(model.id)}>Load →</button></div>)}</div> : <div className="simple-empty">Your saved models will appear here.</div>}<details className="simple-save-location"><summary>Save location</summary><span className="mono">{state.modelDirectory}</span></details></section>}
      </>}
      <footer className="simple-footer"><span>Calculations run in this browser.</span><a href="/?studio=1">Open inspector & chat ↗</a></footer>
    </main>
  </div>;
}
