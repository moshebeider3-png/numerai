import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { TextDecoder as NumeraiTextDecoder, TextEncoder as NumeraiTextEncoder, TEXT_CODEC_FORMAT, TEXT_VOCABULARY, TEXT_VOCABULARY_VERSION, chunkInputSequence, normalizeTokenOutputs, parseTokenIdSequence, type Activation, type ChunkedInput, type ExecutionTrace, type NetworkModel, type TokenOutputAdjustment } from '../engine/index.js';
import type { StudioState } from './api.js';
import { TraceLayer } from './Execution.js';
import type { LayerTrace } from '../engine/index.js';
import { NetworkDiagram } from './NetworkDiagram.js';
import { displayNumber } from './format.js';
import { getChatChallenge, getLevelChallenge, LEVEL_CHALLENGES, type ChatChallenge } from './levels.js';

const textEncoder = new NumeraiTextEncoder();
const textDecoder = new NumeraiTextDecoder();

interface ChatTurn {
  id: number;
  prompt: string;
  modelName: string;
  model: NetworkModel;
  status: 'running' | 'complete' | 'error';
  encodedIds?: number[];
  chunkedInput?: ChunkedInput;
  traces?: ExecutionTrace[];
  tokenIds?: number[];
  adjustmentCount?: number;
  response?: string;
  normalizationNotice?: string;
  error?: string;
  archived?: boolean;
  challenge?: ChatChallenge;
  challengePassed?: boolean;
}

const CHAT_HISTORY_KEY = 'numerai-chat-history-v1';
const CHAT_HISTORY_LIMIT = 40;
const CHAT_HISTORY_STORAGE_LIMIT = 400_000;
interface StoredChatTurn {
  id: number;
  prompt: string;
  modelName: string;
  status: 'running' | 'complete' | 'error';
  response?: string;
  error?: string;
  challengeId?: string;
  challengePassed?: boolean;
}

function restoreChatHistory(model: NetworkModel): { turns: ChatTurn[]; notice: string } {
  try {
    const raw = localStorage.getItem(CHAT_HISTORY_KEY);
    if (!raw) return { turns: [], notice: '' };
    if (raw.length > CHAT_HISTORY_STORAGE_LIMIT) return { turns: [], notice: 'Saved chat history is larger than this browser can safely restore.' };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !('version' in parsed) || parsed.version !== 1 || !('turns' in parsed) || !Array.isArray(parsed.turns))
      return { turns: [], notice: 'Saved chat history has an unsupported format and was not loaded.' };
    const turns = parsed.turns.slice(-CHAT_HISTORY_LIMIT).flatMap((item: unknown): ChatTurn[] => {
      if (!item || typeof item !== 'object') return [];
      const value = item as Partial<StoredChatTurn>;
      if (typeof value.id !== 'number' || !Number.isSafeInteger(value.id) || value.id < 1 || typeof value.prompt !== 'string' || typeof value.modelName !== 'string') return [];
      if (value.prompt.length > CHAT_HISTORY_STORAGE_LIMIT || (value.response !== undefined && typeof value.response !== 'string') || (value.error !== undefined && typeof value.error !== 'string')) return [];
      const status = value.status === 'complete' || value.status === 'error' ? value.status : 'error';
      const challenge = getChatChallenge(value.challengeId);
      return [{
        id: value.id,
        prompt: value.prompt,
        modelName: value.modelName,
        model,
        status,
        response: status === 'complete' ? value.response ?? '' : undefined,
        error: status === 'error' ? value.error ?? 'This message was interrupted before it finished. Retry it to run it again.' : undefined,
        archived: true,
        challenge,
        challengePassed: value.challengePassed,
      }];
    });
    return { turns, notice: turns.length ? 'Chat messages are saved on this device. Reloaded messages keep their text; calculation traces are not stored.' : '' };
  } catch {
    return { turns: [], notice: 'This browser could not read the saved chat history. You can still start a new chat.' };
  }
}

type BatchResult = StudioState & { batchExecution: ExecutionTrace[] };
interface NetworkChatProps {
  state: StudioState;
  busy: boolean;
  activeChallengeId: string | null;
  onActiveChallengeChange: (challengeId: string | null) => void;
  onBrowseLevels: () => void;
  onChallengeComplete: (challengeId: string) => void;
  execute: (chunks: number[][]) => Promise<BatchResult | null>;
}

function ChatWindowCalculation({ chunk, trace, tokenIds, adjustments, adjustmentCount }: { chunk: ChunkedInput['chunks'][number]; trace: ExecutionTrace; tokenIds?: number[]; adjustments: TokenOutputAdjustment[]; adjustmentCount: number }) {
  const [layerPage, setLayerPage] = useState(0);
  const pageSize = 12;
  const visibleLayers = trace.layers.slice(layerPage * pageSize, (layerPage + 1) * pageSize);
  return <section className="chat-window-calculation">
    <div className="chat-window-heading"><strong>Window {chunk.index + 1}</strong><span>{chunk.start === chunk.end ? 'Empty message' : `Token positions ${chunk.start + 1}–${chunk.end}`}{chunk.paddingCount ? ` · ${chunk.paddingCount} padded zeros` : ''}</span></div>
    <div className="chat-value-grid">
      <div><span>Input values</span><code aria-label="Values sent into the network">[{chunk.values.map(value => displayNumber(value)).join(', ')}]</code></div>
      <div><span>Raw network outputs</span><code aria-label="Network output numbers">[{trace.outputs.map(value => displayNumber(value)).join(', ')}]</code></div>
      {tokenIds && <div><span>Valid output token IDs</span><code aria-label="Valid output token IDs">[{tokenIds.join(', ')}]</code></div>}
    </div>
    {adjustmentCount > 0 && <div className="chat-adjustments"><span>Output conversions · original → rounded → valid ID</span><code aria-label="Output ID adjustments">{adjustments.map(item => `Output ${item.index + 1}: ${displayNumber(item.value)} → ${String(item.roundedId)} → ${item.tokenId}`).join('\n')}</code>{adjustmentCount > adjustments.length && <p>Showing {adjustments.length} of {adjustmentCount} conversions in this window.</p>}</div>}
    <div className="trace-title"><h3>Calculation by layer</h3><span className="subtle">Full precision is retained in the engine.</span></div>
    {trace.layers.length > pageSize && <div className="pagination"><span>Layers {layerPage * pageSize + 1}–{Math.min((layerPage + 1) * pageSize, trace.layers.length)} of {trace.layers.length}</span><button type="button" disabled={layerPage === 0} onClick={() => setLayerPage(page => page - 1)}>Previous layers</button><button type="button" disabled={(layerPage + 1) * pageSize >= trace.layers.length} onClick={() => setLayerPage(page => page + 1)}>Next layers</button></div>}
    <div className="learning-layer-guides">{visibleLayers.map(layer => { const activation = activationExplanation(layer.activation); return <article className="learning-layer-guide" key={layer.index}><span>Layer {layer.index + 1} · {activation.formula}</span><p>For each neuron: multiply matching weights and inputs, add the products, add bias, then apply {layer.activation}.</p><code className="learning-worked-example" aria-label={`Worked example for layer ${layer.index + 1}`}>{workedNeuronExample(layer)}</code><small>{activation.description} Each neuron's result feeds the next layer.</small></article>; })}</div>
    {visibleLayers.map(layer => <TraceLayer key={layer.index} layer={layer} last={layer.index === trace.layers.length - 1} />)}
  </section>;
}

function activationExplanation(activation: Activation): { formula: string; description: string } {
  switch (activation) {
    case 'relu': return { formula: 'a = max(0, z)', description: 'ReLU keeps positive values and turns negative values into zero.' };
    case 'sigmoid': return { formula: 'a = 1 / (1 + e^(−z))', description: 'Sigmoid squashes the value into a range from 0 to 1.' };
    case 'tanh': return { formula: 'a = tanh(z)', description: 'Tanh squashes the value into a range from −1 to 1.' };
    case 'linear': return { formula: 'a = z', description: 'Linear activation passes the value through unchanged.' };
  }
}

function workedNeuronExample(layer: LayerTrace): string {
  const neuron = layer.neurons[0];
  if (!neuron) return 'This layer has no neuron values to display.';
  const products = neuron.weights.slice(0, 4).map((weight, index) => `${displayNumber(weight)} × ${displayNumber(layer.inputs[index])}`);
  const more = neuron.weights.length > products.length ? ` + … (${neuron.weights.length - products.length} more products)` : '';
  return `${products.join(' + ')}${more} = ${displayNumber(neuron.weightedSum)}; add bias ${displayNumber(neuron.bias)} → ${displayNumber(neuron.preActivation)}; ${layer.activation} → ${displayNumber(neuron.output)}`;
}

function LearningFlow({ turn }: { turn: ChatTurn }) {
  const inputTokens = turn.encodedIds?.length ?? 0;
  const windows = turn.chunkedInput?.chunks.length ?? 0;
  const outputs = turn.tokenIds?.length ?? 0;
  const sizes = turn.model.layers.map(layer => layer.weights.length);
  const shownSizes = sizes.length > 8 ? [...sizes.slice(0, 4), '…', ...sizes.slice(-4)] : sizes;
  const neurons = shownSizes.join(' → ');
  const steps = [
    { title: 'Your message', value: `${turn.prompt.length} characters`, detail: 'Text to process' },
    { title: 'Token IDs', value: inputTokens.toLocaleString(), detail: `Vocabulary ${TEXT_VOCABULARY_VERSION}` },
    { title: 'Input windows', value: windows.toLocaleString(), detail: `${turn.model.inputSize} numbers each` },
    { title: 'Network layers', value: neurons, detail: `${turn.model.layers.length} weighted stages` },
    { title: 'Valid output IDs', value: outputs.toLocaleString(), detail: 'Rounded and range checked' },
    { title: 'English reply', value: `${turn.response?.length ?? 0} characters`, detail: 'Decoded from model output' },
  ];
  return <section className="learning-flow" aria-label="Message processing steps">
    {steps.map((step, index) => <div className="learning-flow-step" key={step.title}>
      <span>{index + 1}</span><div><strong>{step.title}</strong><b>{step.value}</b><small>{step.detail}</small></div>
    </div>)}
  </section>;
}

function ChatCalculation({ turn }: { turn: ChatTurn }) {
  const [windowPage, setWindowPage] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const chunks = turn.chunkedInput?.chunks ?? [];
  const traces = turn.traces ?? [];
  const pageSize = 4;
  const visibleChunks = chunks.slice(windowPage * pageSize, (windowPage + 1) * pageSize);

  function outputOffsetForWindow(windowIndex: number): number {
    return traces.slice(0, windowIndex).reduce((sum, trace) => sum + trace.outputs.length, 0);
  }
  function tokenIdsForWindow(windowIndex: number, outputCount: number): number[] | undefined {
    if (!turn.tokenIds) return undefined;
    const offset = outputOffsetForWindow(windowIndex);
    return turn.tokenIds.slice(offset, offset + outputCount);
  }
  function adjustmentsForWindow(trace: ExecutionTrace, tokenIds: number[] | undefined): { items: TokenOutputAdjustment[]; count: number } {
    if (!tokenIds) return { items: [], count: 0 };
    const items: TokenOutputAdjustment[] = [];
    let count = 0;
    trace.outputs.forEach((value, index) => {
      const roundedId = Math.round(value);
      const tokenId = tokenIds[index];
      if (tokenId !== value) {
        count++;
        if (items.length < 24) items.push({ index, value, roundedId, tokenId });
      }
    });
    return { items, count };
  }

  if (turn.archived) return <details className="chat-calculation archived-calculation">
    <summary>About this saved message</summary>
    <p>This message and reply were saved locally. Calculation traces are kept only for the current page session. Retry the message to rebuild its calculation with the current model.</p>
  </details>;

  return <details className="chat-calculation" onToggle={event => setIsOpen(event.currentTarget.open)}>
    <summary>Expand to inspect the full calculation</summary>
    {isOpen && <div className="chat-calculation-body">
      <p className="learning-intro">Follow the same path the message took: text becomes token IDs, each window runs through the dense network, and its numerical outputs become valid IDs for the reply.</p>
      <LearningFlow turn={turn} />
      {turn.encodedIds && <div className="chat-sequence"><span>Encoded input · {turn.encodedIds.length} token IDs · vocabulary {TEXT_VOCABULARY_VERSION}</span><code aria-label="Encoded token IDs">{turn.encodedIds.join(', ')}</code></div>}
      {turn.chunkedInput && <p className="chat-flow-summary">Processed {turn.chunkedInput.originalSize} token IDs in {turn.chunkedInput.chunks.length} window{turn.chunkedInput.chunks.length === 1 ? '' : 's'} of {turn.chunkedInput.inputSize} inputs. {turn.chunkedInput.paddingCount ? `Added ${turn.chunkedInput.paddingCount} trailing zero${turn.chunkedInput.paddingCount === 1 ? '' : 's'}.` : 'No padding was needed.'}</p>}
      {turn.tokenIds && <div className="chat-sequence"><span>All valid output token IDs</span><code aria-label="All valid output token IDs">{turn.tokenIds.join(', ')}</code></div>}
      {turn.normalizationNotice && <p className="chat-warning">{turn.normalizationNotice}</p>}
      {!!turn.adjustmentCount && <p className="chat-flow-summary">Each network value is rounded to an integer. IDs below 1 become 1; IDs above {TEXT_VOCABULARY.length} wrap through the valid range. For example, with a limit of 500, 501 becomes 1 and 1203 becomes 203.</p>}
      <details className="learning-map" onToggle={event => setShowMap(event.currentTarget.open)}><summary>See the network structure</summary>{showMap && <><p>Circles represent values. Lines show the connections and weight signs for this model. The values shown are from the first input window.</p><NetworkDiagram model={turn.model} execution={traces[0] ?? null} /><div className="learning-map-legend"><span><i className="positive-weight" /> Positive weight</span><span><i className="negative-weight" /> Negative weight</span><span>Hover a line to inspect its exact weight.</span></div></>}</details>
      <details className="learning-glossary"><summary>Learn how to read the calculation</summary><div className="learning-glossary-grid">
        <article><strong>Input × weight</strong><p>Each connection multiplies one incoming value by its own weight. The weight controls how strongly that input contributes.</p></article>
        <article><strong>Weighted sum · Σwx</strong><p>Add all the input × weight products for one neuron.</p></article>
        <article><strong>Bias · b</strong><p>Add the neuron's bias once, after summing its weighted inputs.</p></article>
        <article><strong>Activation · a</strong><p>Apply the layer's activation rule. The neuron's result becomes an input to the next layer.</p></article>
      </div><code className="learning-equation">z = Σ(wᵢ × xᵢ) + b</code><p className="learning-glossary-note">Then the activation converts z into the neuron's output a.</p></details>
      {chunks.length > pageSize && <div className="pagination"><span>Windows {windowPage * pageSize + 1}–{Math.min((windowPage + 1) * pageSize, chunks.length)} of {chunks.length}</span><button type="button" disabled={windowPage === 0} onClick={() => setWindowPage(page => page - 1)}>Previous windows</button><button type="button" disabled={(windowPage + 1) * pageSize >= chunks.length} onClick={() => setWindowPage(page => page + 1)}>Next windows</button></div>}
      {visibleChunks.map(chunk => {
        const trace = traces[chunk.index];
        if (!trace) return null;
        const tokenIds = tokenIdsForWindow(chunk.index, trace.outputs.length);
        const adjustmentData = adjustmentsForWindow(trace, tokenIds);
        return <div className="learning-window" key={chunk.index}>
          <ChatWindowCalculation chunk={chunk} trace={trace} tokenIds={tokenIds} adjustments={adjustmentData.items} adjustmentCount={adjustmentData.count} />
        </div>;
      })}
      {!turn.encodedIds && !turn.chunkedInput && !turn.traces && !turn.error && <p className="chat-flow-summary">Calculation details are not available for this message.</p>}
    </div>}
  </details>;
}

export function NetworkChat({ state, busy, activeChallengeId, onActiveChallengeChange, onBrowseLevels, onChallengeComplete, execute }: NetworkChatProps) {
  const [draft, setDraft] = useState('');
  const restoredHistory = useRef<ReturnType<typeof restoreChatHistory> | null>(null);
  if (restoredHistory.current === null) restoredHistory.current = restoreChatHistory(state.model);
  const [turns, setTurns] = useState<ChatTurn[]>(restoredHistory.current.turns);
  const [sending, setSending] = useState(false);
  const [standaloneText, setStandaloneText] = useState('');
  const [standaloneIds, setStandaloneIds] = useState<number[] | null>(null);
  const [idsToDecode, setIdsToDecode] = useState('');
  const [decodedText, setDecodedText] = useState<string | null>(null);
  const [toolError, setToolError] = useState('');
  const [notice, setNotice] = useState('');
  const [historyNotice, setHistoryNotice] = useState(restoredHistory.current.notice);
  const activeChallenge = getLevelChallenge(activeChallengeId) ?? null;
  const turnNumber = useRef(turns.reduce((maximum, turn) => Math.max(maximum, turn.id), 0));
  const skipInitialPersistence = useRef(true);
  const sendLock = useRef(false);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const inputLocked = busy || sending;

  useEffect(() => {
    if (!activeChallenge) return;
    setDraft(activeChallenge.input);
    composerRef.current?.focus();
  }, [activeChallenge?.id]);

  useEffect(() => {
    const transcript = transcriptRef.current;
    if (transcript) transcript.scrollTop = transcript.scrollHeight;
  }, [turns]);

  useEffect(() => {
    if (skipInitialPersistence.current) {
      skipInitialPersistence.current = false;
      return;
    }
    const storedTurns: StoredChatTurn[] = turns.slice(-CHAT_HISTORY_LIMIT).map(turn => ({
      id: turn.id,
      prompt: turn.prompt,
      modelName: turn.modelName,
      status: turn.status,
      response: turn.response,
      error: turn.error,
      challengeId: turn.challenge?.id,
      challengePassed: turn.challengePassed,
    }));
    const serialized = JSON.stringify({ version: 1, turns: storedTurns });
    if (serialized.length > CHAT_HISTORY_STORAGE_LIMIT) {
      setHistoryNotice('This chat is too large for browser storage. It remains available until you close or reload this page.');
      return;
    }
    try {
      localStorage.setItem(CHAT_HISTORY_KEY, serialized);
      setHistoryNotice(turns.length > CHAT_HISTORY_LIMIT
        ? `Chat is saved on this device. The latest ${CHAT_HISTORY_LIMIT} turns are kept across reloads.`
        : 'Chat is saved on this device. Calculation traces last for this page session.');
    } catch {
      setHistoryNotice('Browser storage is unavailable. Chat stays here until you reload; export or save your model separately.');
    }
  }, [turns]);

  function updateTurn(id: number, patch: Partial<ChatTurn>) {
    setTurns(current => current.map(turn => turn.id === id ? { ...turn, ...patch } : turn));
  }

  function clearChat() {
    setTurns([]);
    onActiveChallengeChange(null);
    try {
      localStorage.removeItem(CHAT_HISTORY_KEY);
      setHistoryNotice('Chat cleared from this device.');
    } catch {
      setHistoryNotice('Chat cleared from this page, but browser storage would not allow the saved copy to be removed.');
    }
  }

  async function sendMessage(text = draft, retryId?: number) {
    if (!text.trim() || inputLocked || sendLock.current) return;
    const prompt = text;
    const id = retryId ?? ++turnNumber.current;
    const modelName = state.model.name;
    const challenge = retryId === undefined
      ? activeChallenge?.input === prompt ? activeChallenge : undefined
      : turns.find(turn => turn.id === retryId)?.challenge;
    sendLock.current = true;
    setSending(true);
    if (retryId === undefined) setDraft('');
    setToolError('');
    setNotice('');
    if (retryId === undefined) setTurns(current => [...current, { id, prompt, modelName, model: state.model, status: 'running', challenge }]);
    else updateTurn(id, { prompt, modelName, model: state.model, status: 'running', encodedIds: undefined, chunkedInput: undefined, traces: undefined, tokenIds: undefined, adjustmentCount: undefined, response: undefined, normalizationNotice: undefined, error: undefined, archived: false, challengePassed: undefined });
    onActiveChallengeChange(null);

    try {
      if (prompt.length * 24 > state.budget.memoryBytes) throw new Error('This message is too large for the current memory budget.');
      const encodedIds = textEncoder.encode(prompt);
      const chunkedInput = chunkInputSequence(encodedIds, state.model.inputSize, state.budget);
      updateTurn(id, { encodedIds, chunkedInput });
      const result = await execute(chunkedInput.chunks.map(chunk => chunk.values));
      if (!result?.batchExecution) {
        updateTurn(id, { status: 'error', error: 'The network could not run this message. See the error notice above for details.' });
        return;
      }
      const traces = result.batchExecution;
      const outputs = traces.flatMap(trace => trace.outputs);
      const normalized = normalizeTokenOutputs(outputs);
      const response = textDecoder.decode(normalized.ids);
      const correctionExamples = normalized.adjustments.slice(0, 3).map(item => `${displayNumber(item.value)} → ${item.tokenId}`).join('; ');
      const normalizationNotice = normalized.adjustmentCount
        ? `${normalized.adjustmentCount} network ${normalized.adjustmentCount === 1 ? 'value was' : 'values were'} converted to valid token IDs by rounding and, where needed, clamping or wrapping. ${correctionExamples ? `Examples: ${correctionExamples}. ` : ''}The expanded trace lists each original value and its final ID.`
        : undefined;
      const challengePassed = challenge ? response === challenge.target : undefined;
      updateTurn(id, { status: 'complete', encodedIds, chunkedInput, traces, tokenIds: normalized.ids, adjustmentCount: normalized.adjustmentCount, response, normalizationNotice, challengePassed });
      if (challenge && challengePassed) onChallengeComplete(challenge.id);
    } catch (error) {
      updateTurn(id, { status: 'error', error: error instanceof Error ? error.message : 'The network could not process this message.' });
    } finally {
      sendLock.current = false;
      setSending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendMessage();
  }
  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void sendMessage();
    }
  }

  function encodeStandalone() {
    try {
      const ids = textEncoder.encode(standaloneText);
      setStandaloneIds(ids);
      setIdsToDecode(JSON.stringify(ids));
      setDecodedText(null);
      setToolError('');
      setNotice(`Encoded ${standaloneText.length} UTF-16 code units as ${ids.length} vocabulary token IDs.`);
    } catch (error) { setToolError(error instanceof Error ? error.message : 'Text could not be encoded.'); }
  }
  function decodeStandalone() {
    try {
      setDecodedText(textDecoder.decode(parseTokenIdSequence(idsToDecode)));
      setToolError('');
      setNotice('Decoded the token IDs without changing their order or spacing.');
    } catch (error) { setDecodedText(null); setToolError(error instanceof Error ? error.message : 'Token IDs could not be decoded.'); }
  }
  async function copyText(text: string, label: string) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable.');
      await navigator.clipboard.writeText(text);
      setNotice(`Copied the ${label}.`);
    } catch { setToolError(`Clipboard access is unavailable. You can still select and copy the ${label}.`); }
  }
  function exportIds() {
    if (standaloneIds === null) return;
    const payload = { format: TEXT_CODEC_FORMAT, vocabularyVersion: TEXT_VOCABULARY_VERSION, ids: standaloneIds };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2) + '\n'], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'numerai-token-ids.json'; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <section className="simple-card network-chat" aria-label="Chat with your network">
    <div className="network-chat-heading">
      <div><span className="eyebrow">LOCAL NEURAL NETWORK</span><h2>{state.model.name}</h2></div>
      <div className="network-chat-heading-actions"><span className="tiny-badge">{state.model.inputSize} INPUTS · {state.model.layers.length} LAYERS</span><button className="text-button" type="button" disabled={inputLocked || turns.length === 0} onClick={clearChat}>Clear chat</button></div>
    </div>
    <p className="simple-help network-chat-intro">Send a message through this model. Expand any reply to inspect its encoded input, network outputs, and layer-by-layer calculations.</p>
    <p className="chat-independence-note"><strong>Each message is an independent run.</strong> Earlier chat turns are shown for reference, but they are not fed into the network as context.</p>
    {activeChallenge && <div className="chat-active-challenge"><div><span>LEVEL {activeChallenge.level} GOAL</span><p>Send <strong>{activeChallenge.input}</strong> and match <strong>{activeChallenge.target}</strong> exactly.</p></div><button type="button" className="text-button" onClick={() => onActiveChallengeChange(null)}>Clear goal</button></div>}
    <details className="chat-challenges"><summary>Quick start and levels</summary><p>Try the first challenge here, or open Levels for the full progression and optional hints.</p><div className="chat-challenge-list quick-level-list"><button type="button" className={activeChallenge?.id === 'hello-hi' ? 'selected' : ''} onClick={() => { const first = LEVEL_CHALLENGES[0]!; onActiveChallengeChange(first.id); setDraft(first.input); composerRef.current?.focus(); }}><strong>Return a greeting</strong><span><code>hello</code><b>→</b><code>hi</code></span></button><button type="button" onClick={onBrowseLevels}><strong>Browse all levels</strong><span>Six challenges <b>→</b></span></button></div></details>
    <div className="chat-transcript" ref={transcriptRef} role="log" aria-label="Conversation" aria-live="polite">
      {turns.length === 0 ? <div className="chat-empty"><span className="chat-empty-mark">N</span><strong>Start a conversation with your network</strong><p>Your message is encoded and run through the current model. The reply is decoded from its actual numerical outputs.</p></div> : turns.map(turn => <article className="chat-turn" key={turn.id}>
        <div className="chat-bubble chat-user"><span className="chat-sender">You</span><p>{turn.prompt}</p></div>
        <div className="chat-bubble chat-assistant"><span className="chat-sender">{turn.modelName}</span>
          {turn.status === 'running' ? <p className="chat-thinking">Running the message through your network…</p> : turn.status === 'error' ? <><p className="chat-error">{turn.error}</p><div className="chat-error-actions"><button type="button" className="secondary-button" disabled={inputLocked} onClick={() => void sendMessage(turn.prompt, turn.id)}>Retry with current model</button><button type="button" className="text-button" disabled={inputLocked} onClick={() => { setDraft(turn.prompt); composerRef.current?.focus(); }}>Edit message</button></div></> : <p className="chat-response">{turn.response}</p>}
          {turn.challenge && turn.status === 'complete' && <div className={`chat-challenge-outcome ${turn.challengePassed ? 'passed' : ''}`} role="status"><strong>{turn.challengePassed ? 'Challenge complete' : 'Not matched yet'}</strong><span>Goal: “{turn.challenge.target}”</span></div>}
          {turn.status !== 'running' && <ChatCalculation turn={turn} />}
        </div>
      </article>)}
    </div>
    <form className="network-chat-composer" onSubmit={submit}>
      <label className="sr-only" htmlFor="network-chat-input">Message to NumerAI</label>
      <textarea ref={composerRef} id="network-chat-input" aria-label="Message to NumerAI" rows={3} value={draft} disabled={inputLocked} onChange={event => { setDraft(event.target.value); if (activeChallenge && event.target.value !== activeChallenge.input) onActiveChallengeChange(null); }} onKeyDown={handleComposerKeyDown} placeholder="Message your network…" />
      <div className="network-chat-composer-footer"><span>Enter to send · Shift+Enter for a new line</span><button className="primary-button" type="submit" disabled={inputLocked || !draft.trim()}>Send</button></div>
    </form>
    <p className="codec-note">This is your numerical network, not an LLM. The chat displays its actual decoded output; it does not add language understanding or generate text on its own.</p>
    <details className="codec-standalone"><summary>Standalone encode and decode tools</summary><div className="codec-grid">
      <div className="codec-panel"><span className="codec-step-label">ENCODE ONLY</span><h3>English to token IDs</h3><label htmlFor="standalone-encode-text">Text to encode</label><textarea id="standalone-encode-text" aria-label="Text to encode" rows={4} value={standaloneText} onChange={event => { setStandaloneText(event.target.value); setStandaloneIds(null); setIdsToDecode(''); setDecodedText(null); setToolError(''); }} /><button className="secondary-button" onClick={encodeStandalone}>Encode text</button>{standaloneIds !== null && <><label htmlFor="standalone-encoded-ids">Encoded token IDs</label><textarea id="standalone-encoded-ids" aria-label="Encoded token IDs" className="codec-numbers" readOnly rows={3} value={standaloneIds.join(', ')} /><div className="codec-actions"><button className="secondary-button" onClick={() => copyText(standaloneIds.join(', '), 'token IDs')}>Copy IDs</button><button className="secondary-button" onClick={exportIds}>Export JSON</button></div></>}</div>
      <div className="codec-panel"><span className="codec-step-label">DECODE ONLY</span><h3>Token IDs to English</h3><label htmlFor="codec-ids">Paste IDs or a NumerAI token JSON export</label><textarea id="codec-ids" rows={5} value={idsToDecode} onChange={event => { setIdsToDecode(event.target.value); setDecodedText(null); setToolError(''); setNotice(''); }} placeholder="For example: 140, 1, 2, 3" /><button className="primary-button" onClick={decodeStandalone}>Decode IDs</button>{decodedText !== null && <><label htmlFor="codec-decoded">Decoded text</label><textarea id="codec-decoded" rows={6} readOnly value={decodedText} /><button className="secondary-button" onClick={() => copyText(decodedText, 'decoded text')}>Copy text</button></>}</div>
    </div></details>
    {historyNotice && <p className="chat-history-notice" role="status">{historyNotice}</p>}
    {toolError && <p className="chat-tool-error" role="alert">{toolError}</p>}{notice && <p className="chat-tool-notice" role="status">{notice}</p>}
  </section>;
}
