import { useEffect, useState, type FormEvent } from 'react';
import { parseInputs } from '../commands/interpreter.js';
import type { ExecutionTrace, NetworkModel } from '../engine/index.js';
import { displayNumber } from './format.js';
import { DigitEntry } from './DigitEntry.js';
import type { LayerTrace } from '../engine/index.js';

function VectorPreview({ values }: { values: number[] }) {
  return <>{values.slice(0, 8).map(value => displayNumber(value)).join(', ')}{values.length > 8 ? `, … (first 8 of ${values.length}; full values in trace export)` : ''}</>;
}
export function TraceLayer({ layer, last }: { layer: LayerTrace; last: boolean }) {
  const [rowPage, setRowPage] = useState(0);
  const [inputPage, setInputPage] = useState(0);
  return <details className="trace-layer" open>
    <summary><span className="layer-marker">L{layer.index + 1}</span><strong>{last ? 'Output layer' : 'Hidden layer'}</strong><span className="activation-badge">{layer.activation}</span><span className="subtle">{layer.neurons.length} neurons</span></summary>
    {(layer.neurons.length > 24 || layer.inputs.length > 16) && <div className="pagination trace-pagination"><span>Neurons {rowPage * 24 + 1}–{Math.min((rowPage + 1) * 24, layer.neurons.length)} of {layer.neurons.length} · Products {inputPage * 16 + 1}–{Math.min((inputPage + 1) * 16, layer.inputs.length)} of {layer.inputs.length}</span><button disabled={rowPage === 0} onClick={() => setRowPage(rowPage - 1)}>Previous neurons</button><button disabled={(rowPage + 1) * 24 >= layer.neurons.length} onClick={() => setRowPage(rowPage + 1)}>Next neurons</button><button disabled={inputPage === 0} onClick={() => setInputPage(inputPage - 1)}>Previous products</button><button disabled={(inputPage + 1) * 16 >= layer.inputs.length} onClick={() => setInputPage(inputPage + 1)}>Next products</button></div>}
    <div className="table-scroll"><table className="trace-table"><thead><tr><th>NEURON / PRODUCTS w × x</th><th>Σ wx</th><th>BIAS</th><th>Σ wx + b</th><th>{layer.activation.toUpperCase()} → a</th></tr></thead><tbody>{layer.neurons.slice(rowPage * 24, (rowPage + 1) * 24).map((neuron, offset) => { const i = rowPage * 24 + offset; return <tr key={i}><td><strong>n{i + 1}</strong><div className="products mono">{neuron.products.slice(inputPage * 16, (inputPage + 1) * 16).map((product, offset) => { const j = inputPage * 16 + offset; return <div key={j} title={`Full precision product: ${product}`}>{displayNumber(neuron.weights[j])} × {displayNumber(layer.inputs[j])} = {displayNumber(product)}</div>; })}</div></td><td className="mono" title={String(neuron.weightedSum)}>{displayNumber(neuron.weightedSum)}</td><td className="mono" title={String(neuron.bias)}>{displayNumber(neuron.bias)}</td><td className="mono" title={String(neuron.preActivation)}>{displayNumber(neuron.preActivation)}</td><td className="mono result-cell" title={String(neuron.output)}>{displayNumber(neuron.output)}</td></tr>; })}</tbody></table></div>
    <div className="trace-vector mono">Layer output: [<VectorPreview values={layer.outputs} />]</div>
  </details>;
}

function exportTrace(trace: ExecutionTrace) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(trace, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'numerai-execution.json'; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Execution({ model, trace, disabled, dirty, onRun }: { model: NetworkModel; trace: ExecutionTrace | null; disabled: boolean; dirty: boolean; onRun: (inputs: number[]) => Promise<void> }) {
  const [text, setText] = useState('0.5, 0.8');
  const [error, setError] = useState('');
  const [digitMode, setDigitMode] = useState(true);
  const [outputPage, setOutputPage] = useState(0);
  const [layerPage, setLayerPage] = useState(0);
  useEffect(() => { setOutputPage(0); setLayerPage(0); }, [trace]);
  useEffect(() => { setText(Array.from({ length: model.inputSize }, (_, i) => i === 0 ? '0.5' : '0.8').join(', ')); setError(''); }, [model.inputSize]);
  function validate(value: string): number[] {
    const inputs = parseInputs(value);
    if (inputs.length !== model.inputSize) throw new Error(`Enter exactly ${model.inputSize} inputs; received ${inputs.length}.`);
    return inputs;
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    try { const inputs = validate(text); setError(''); await onRun(inputs); }
    catch (error) { setError(error instanceof Error ? error.message : 'Invalid inputs.'); }
  }
  return <section className="execution panel" aria-label="Execution">
    <div className="panel-heading"><div><span className="eyebrow">FORWARD PROPAGATION</span><h2>Follow the numbers</h2></div><span className="tiny-badge">LOCAL CPU</span></div>
    <div className="execution-body">
      <div className="entry-mode"><span>Input entry</span><button className={!digitMode ? 'active' : ''} onClick={() => setDigitMode(false)}>Any number</button><button className={digitMode ? 'active' : ''} onClick={() => setDigitMode(true)}>Digits after 0.</button></div>
      {digitMode ? <DigitEntry key={model.inputSize} count={model.inputSize} disabled={disabled} label="Input digits" actionLabel="▶ Run model" onApply={values => { setText(values.join(', ')); setError(''); void onRun(values); }} /> : <form className="run-form" onSubmit={submit}><label htmlFor="execution-inputs">Input vector <span className="subtle">{model.inputSize} values</span><input id="execution-inputs" className="mono" value={text} aria-invalid={!!error} disabled={disabled} onChange={event => { setText(event.target.value); try { validate(event.target.value); setError(''); } catch (error) { setError(error instanceof Error ? error.message : 'Invalid input.'); } }} /></label><button className="primary-button" disabled={disabled} type="submit">▶ Run model</button></form>}
      {dirty && <p className="helper-text">Apply or discard model edits before running.</p>}
      {error && <div role="alert" className="error-box">{error}</div>}
      {trace ? <>
        <div className="output-card"><span className="eyebrow">FINAL OUTPUT</span><div className="output-values">{trace.outputs.slice(outputPage * 32, (outputPage + 1) * 32).map((value, i) => <div key={i}><span>y{outputPage * 32 + i + 1}</span><strong className="mono" title={String(value)}>{displayNumber(value)}</strong></div>)}</div>{trace.outputs.length > 32 && <div className="pagination"><span>Outputs {outputPage * 32 + 1}–{Math.min((outputPage + 1) * 32, trace.outputs.length)} of {trace.outputs.length}</span><button disabled={outputPage === 0} onClick={() => setOutputPage(outputPage - 1)}>Previous outputs</button><button disabled={(outputPage + 1) * 32 >= trace.outputs.length} onClick={() => setOutputPage(outputPage + 1)}>Next outputs</button></div>}<span className="helper-text">Computed from [<VectorPreview values={trace.inputs} />] through {trace.layers.length} layers.</span></div>
        <div className="trace-title"><h3>Calculation trace</h3><span className="subtle">Full precision is kept in the engine.</span></div>
        <div className="pagination"><button onClick={() => exportTrace(trace)}>↓ Export full trace JSON</button>{trace.layers.length > 12 && <><span>Layers {layerPage * 12 + 1}–{Math.min((layerPage + 1) * 12, trace.layers.length)} of {trace.layers.length}</span><button disabled={layerPage === 0} onClick={() => setLayerPage(layerPage - 1)}>Previous layers</button><button disabled={(layerPage + 1) * 12 >= trace.layers.length} onClick={() => setLayerPage(layerPage + 1)}>Next layers</button></>}</div>
        {trace.layers.slice(layerPage * 12, (layerPage + 1) * 12).map(layer => <TraceLayer key={layer.index} layer={layer} last={layer.index === trace.layers.length - 1} />)}
      </> : <div className="empty-execution"><div className="empty-symbol">ƒ(x)</div><h3>A calculation you can see.</h3><p>Run an input to inspect every weighted sum, bias addition, and activation. No training or external AI service is involved.</p></div>}
    </div>
  </section>;
}
