import { useEffect, useState } from 'react';
import { ACTIVATIONS, addLayer, removeLayer, resizeInputs, resizeLayer, validateModel, type Activation, type NetworkModel, type ResourceBudget } from '../engine/index.js';
import { DigitEntry } from './DigitEntry.js';

function NumberField({ value, onChange, label, disabled }: { value: number; onChange: (value: number) => void; label: string; disabled: boolean }) {
  const invalid = !Number.isFinite(value);
  return <input type="number" step="any" aria-label={label} aria-invalid={invalid} disabled={disabled} value={invalid ? '' : value} onChange={event => onChange(event.target.value === '' ? NaN : Number(event.target.value))} />;
}

function DimensionInput({ value, label, disabled, onResize }: { value: number; label: string; disabled: boolean; onResize: (value: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText(String(value)); }, [value]);
  const valid = /^\d+$/.test(text) && Number.isSafeInteger(Number(text)) && Number(text) > 0;
  return <label>{label}<div className="dimension-control"><input type="number" min="1" step="1" aria-label={label} aria-invalid={!valid} value={text} disabled={disabled} onChange={event => setText(event.target.value)} /><button className="secondary-button" disabled={disabled || !valid || Number(text) === value} onClick={() => onResize(Number(text))}>Resize</button></div>{!valid && <span className="field-error">Enter a positive integer.</span>}</label>;
}

export function ModelEditor({ model, budget, busy, onApply, onDirty }: { model: NetworkModel; budget: ResourceBudget; busy: boolean; onApply: (model: NetworkModel) => Promise<boolean>; onDirty: (dirty: boolean) => void }) {
  const [draft, setDraft] = useState<NetworkModel>(structuredClone(model));
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState('');
  const [newSize, setNewSize] = useState(3);
  const [digitMode, setDigitMode] = useState(true);
  const [rowPage, setRowPage] = useState(0);
  const [columnPage, setColumnPage] = useState(0);
  useEffect(() => { setDraft(structuredClone(model)); setError(''); }, [model]);
  useEffect(() => { setSelected(0); }, [model.inputSize, model.layers.length, model.name]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(model);
  const issues = validateModel(draft, budget);
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  const index = Math.min(selected, draft.layers.length - 1);
  const layer = draft.layers[index];
  const inputSize = index === 0 ? draft.inputSize : draft.layers[index - 1].weights.length;
  const rowStart = Math.min(rowPage * 24, Math.floor((layer.weights.length - 1) / 24) * 24);
  const columnStart = Math.min(columnPage * 16, Math.floor((inputSize - 1) / 16) * 16);
  const layerStart = Math.floor(index / 24) * 24;
  useEffect(() => { setRowPage(0); setColumnPage(0); }, [index]);
  function edit(change: (model: NetworkModel) => void) {
    const next = structuredClone(draft);
    change(next);
    setDraft(next);
    setError('');
  }
  function transform(change: () => NetworkModel) {
    try { setDraft(change()); setError(''); } catch (error) { setError(error instanceof Error ? error.message : 'Invalid change.'); }
  }
  return <section className="model-editor panel" aria-label="Model editor">
    <div className="panel-heading"><div><span className="eyebrow">MODEL PARAMETERS</span><h2>Inside the network</h2></div><span className={`state-pill ${dirty ? 'unsaved' : ''}`}>{dirty ? 'Unsaved edits' : 'In sync'}</span></div>
    <div className="editor-body">
      <div className="model-settings">
        <label>Model name<input value={draft.name} maxLength={100} disabled={busy} onChange={event => edit(next => { next.name = event.target.value; })} /></label>
        <DimensionInput label="Input count" value={draft.inputSize} disabled={busy || issues.length > 0} onResize={value => transform(() => resizeInputs(draft, value, budget))} />
      </div>
      {draft.layers.length > 24 && <div className="pagination"><span>Layers {layerStart + 1}–{Math.min(layerStart + 24, draft.layers.length)} of {draft.layers.length}</span><button disabled={layerStart === 0} onClick={() => setSelected(layerStart - 24)}>Previous layers</button><button disabled={layerStart + 24 >= draft.layers.length} onClick={() => setSelected(layerStart + 24)}>Next layers</button></div>}
      <div className="layer-tabs" role="tablist" aria-label="Layers">{draft.layers.slice(layerStart, layerStart + 24).map((item, offset) => { const i = layerStart + offset; return <button role="tab" aria-selected={index === i} aria-controls="layer-parameters" key={i} className={index === i ? 'selected' : ''} onClick={() => setSelected(i)}>L{i + 1}<span>{i === draft.layers.length - 1 ? 'Output' : 'Hidden'} · {item.weights.length}</span></button>; })}</div>
      <div id="layer-parameters" role="tabpanel" aria-label={`Layer ${index + 1} parameters`}>
        <div className="layer-settings">
          <label>Activation<select aria-label={`Layer ${index + 1} activation`} value={layer.activation} disabled={busy} onChange={event => edit(next => { next.layers[index].activation = event.target.value as Activation; })}>{ACTIVATIONS.map(activation => <option key={activation}>{activation}</option>)}</select></label>
          <DimensionInput label={`Layer ${index + 1} neuron count`} value={layer.weights.length} disabled={busy || issues.length > 0} onResize={value => transform(() => resizeLayer(draft, index, value, budget))} />
          <button className="danger-link" disabled={busy || draft.layers.length === 1 || issues.length > 0} onClick={() => transform(() => removeLayer(draft, index, budget))}>Remove layer</button>
        </div>
        <div className="table-caption"><span>WEIGHT MATRIX <span className="mono">{layer.weights.length} × {inputSize}</span></span><span>Rows = destination neurons</span></div>
        <div className="entry-mode weight-entry-toggle"><span>Weight entry</span><button className={!digitMode ? 'active' : ''} onClick={() => setDigitMode(false)}>Any number</button><button className={digitMode ? 'active' : ''} onClick={() => setDigitMode(true)}>Digits after 0.</button></div>
        {digitMode && <DigitEntry key={`${index}-${inputSize}-${layer.weights.length}`} count={inputSize * layer.weights.length} disabled={busy} label="Weight digits" actionLabel="Fill weights" onApply={values => edit(next => { next.layers[index].weights = Array.from({ length: layer.weights.length }, (_, i) => values.slice(i * inputSize, (i + 1) * inputSize)); })} onAdvance={() => { if (index < draft.layers.length - 1) setSelected(index + 1); }} />}
        {digitMode && <p className="digits-run-note">Fills weights across each neuron row, then the next row. Biases stay editable below. Use “Any number” for negatives or values outside [0, 1).</p>}
        {(layer.weights.length > 24 || inputSize > 16) && <div className="pagination"><span>Rows {rowStart + 1}–{Math.min(rowStart + 24, layer.weights.length)} of {layer.weights.length} · Columns {columnStart + 1}–{Math.min(columnStart + 16, inputSize)} of {inputSize}</span><button disabled={rowStart === 0} onClick={() => setRowPage(rowPage - 1)}>Previous rows</button><button disabled={rowStart + 24 >= layer.weights.length} onClick={() => setRowPage(rowPage + 1)}>Next rows</button><button disabled={columnStart === 0} onClick={() => setColumnPage(columnPage - 1)}>Previous columns</button><button disabled={columnStart + 16 >= inputSize} onClick={() => setColumnPage(columnPage + 1)}>Next columns</button></div>}
        <div className="table-scroll"><table className="weight-table"><thead><tr><th>NEURON</th>{Array.from({ length: Math.min(16, inputSize - columnStart) }, (_, i) => <th key={i}>w{columnStart + i + 1}</th>)}<th className="bias-heading">BIAS</th></tr></thead><tbody>{layer.weights.slice(rowStart, rowStart + 24).map((row, offset) => { const ni = rowStart + offset; return <tr key={ni}><th>n{ni + 1}</th>{row.slice(columnStart, columnStart + 16).map((weight, offset) => { const wi = columnStart + offset; return <td key={wi}><NumberField disabled={busy} value={weight} label={`Layer ${index + 1} neuron ${ni + 1} weight ${wi + 1}`} onChange={value => edit(next => { next.layers[index].weights[ni][wi] = value; })} /></td>; })}<td className="bias-cell"><NumberField disabled={busy} value={layer.biases[ni]} label={`Layer ${index + 1} neuron ${ni + 1} bias`} onChange={value => edit(next => { next.layers[index].biases[ni] = value; })} /></td></tr>; })}</tbody></table></div>
        <div className="formula-note"><span className="mono">a = {layer.activation}(Σ wᵢxᵢ + b)</span><span>Applied to every neuron in this layer.</span></div>
      </div>
      <div className="add-layer-row"><label>New hidden neurons<input type="number" aria-label="New hidden layer neuron count" min="1" value={Number.isNaN(newSize) ? '' : newSize} disabled={busy} onChange={event => setNewSize(event.target.value === '' ? NaN : Number(event.target.value))} /></label><button className="secondary-button" disabled={busy || issues.length > 0} onClick={() => transform(() => addLayer(draft, newSize, 'tanh', draft.layers.length - 1, budget))}>＋ Add hidden layer</button></div>
      <p className="helper-text">New parameters start at zero. Resizing preserves overlapping values; added or removed columns change the calculation.</p>
      {(issues.length > 0 || error) && <div className="error-box" role="alert">{error}{issues.slice(0, 8).map(issue => <div key={issue.path}><strong>{issue.path}:</strong> {issue.message}</div>)}{issues.length > 8 && <div>…and {issues.length - 8} more errors.</div>}</div>}
    </div>
    <div className="editor-footer"><span>{issues.length > 0 ? 'Fix validation errors to apply.' : dirty ? 'Apply edits to update the real model.' : 'Edit any parameter to explore its effect.'}</span><div><button className="secondary-button" disabled={busy || !dirty} onClick={() => { setDraft(structuredClone(model)); setError(''); }}>Discard</button><button className="primary-button" disabled={busy || !dirty || issues.length > 0} onClick={() => void onApply(draft)}>Apply changes</button></div></div>
  </section>;
}
