import type { ExecutionTrace, NetworkModel } from '../engine/index.js';
import { displayNumber } from './format.js';
import { useState } from 'react';

export function NetworkDiagram({ model, execution }: { model: NetworkModel; execution: ExecutionTrace | null }) {
  const sizes = [model.inputSize, ...model.layers.map(layer => layer.weights.length)];
  const [page, setPage] = useState(0);
  const connectionCount = model.layers.reduce((total, layer) => total + layer.weights.length * layer.weights[0].length, 0);
  if (connectionCount > 2000 || sizes.some(size => size > 48) || sizes.length > 12) {
    const start = Math.min(page * 12, Math.floor((sizes.length - 1) / 12) * 12);
    return <div className="architecture-overview"><p className="helper-text">Grouped architecture view for a large model. All {sizes.length} stages and {connectionCount.toLocaleString()} connections are retained. Inspect exact weights in the paginated editor.</p><div className="architecture-groups">{sizes.slice(start, start + 12).map((count, offset) => { const li = start + offset; return <div className="architecture-group" key={li}><span className="eyebrow">{li === 0 ? 'INPUT' : li === sizes.length - 1 ? 'OUTPUT' : `HIDDEN ${li}`}</span><strong className="mono">{count.toLocaleString()}</strong><span>{li === 0 ? 'values' : `neurons · ${model.layers[li - 1].activation}`}</span></div>; })}</div>{sizes.length > 12 && <div className="pagination"><span>Stages {start + 1}–{Math.min(start + 12, sizes.length)} of {sizes.length}</span><button disabled={start === 0} onClick={() => setPage(page - 1)}>Previous stages</button><button disabled={start + 12 >= sizes.length} onClick={() => setPage(page + 1)}>Next stages</button></div>}</div>;
  }
  const height = Math.max(238, sizes.reduce((maximum, n) => Math.max(maximum, n), 0) * 48 + 90);
  const width = Math.max(600, sizes.length * 165);
  const x = (i: number) => 65 + i * (width - 130) / (sizes.length - 1);
  const y = (layer: number, neuron: number) => height / 2 + (neuron - (sizes[layer] - 1) / 2) * 48;
  return <div className="diagram-scroll">
    <svg className="network-diagram" viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label={`Dense neural network with ${sizes.join(', ')} neurons in successive layers`}>
      {model.layers.map((layer, li) => layer.weights.flatMap((row, ni) => row.map((weight, wi) =>
        <line key={`${li}-${ni}-${wi}`} x1={x(li)} y1={y(li, wi)} x2={x(li + 1)} y2={y(li + 1, ni)} stroke={weight < 0 ? '#b29aea' : '#86dcb0'} strokeWidth={Math.min(2.5, .6 + Math.abs(weight) * .6)} opacity={Math.max(.035, .32 / Math.sqrt(sizes[li] / 2))}>
          <title>{`Layer ${li + 1}, w[${ni + 1}, ${wi + 1}] = ${weight}`}</title>
        </line>)))}
      {sizes.map((n, li) => <g key={li}>
        <text x={x(li)} y={24} textAnchor="middle" className="diagram-label">{li === 0 ? 'INPUT' : li === sizes.length - 1 ? 'OUTPUT' : `HIDDEN ${li}`}</text>
        <text x={x(li)} y={height - 14} textAnchor="middle" className="diagram-subtitle">{li === 0 ? `${n} values` : `${n} ${n === 1 ? 'neuron' : 'neurons'} · ${model.layers[li - 1].activation}`}</text>
        {Array.from({ length: n }, (_, ni) => {
          const value = execution ? li === 0 ? execution.inputs[ni] : execution.layers[li - 1]?.outputs[ni] : undefined;
          return <g key={ni}>
            <circle cx={x(li)} cy={y(li, ni)} r={18} fill={li === sizes.length - 1 ? '#253e32' : '#17212c'} stroke={li === sizes.length - 1 ? '#b9f7d0' : '#536776'} strokeWidth={1.4} />
            <text x={x(li)} y={y(li, ni) + 4} textAnchor="middle" className="node-label">{value === undefined ? `${li === 0 ? 'x' : 'n'}${ni + 1}` : displayNumber(value, 3)}</text>
            <title>{value === undefined ? `Neuron ${ni + 1}` : `Neuron ${ni + 1}: ${value}`}</title>
          </g>;
        })}
      </g>)}
    </svg>
  </div>;
}
