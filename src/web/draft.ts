import { ACTIVATIONS, ENTRY_SIZES, SIMPLE_INPUT_SIZE, SIMPLE_MAX_HIDDEN_NEURONS, digitsForEntrySize, layerEntryProgress, preflightArchitecture, requireCompleteLayer, type Activation, type DigitLayer, type ResourceBudget } from '../engine/index.js';

export const DRAFT_KEY = 'numerai-unfinished-model-v1';
export interface BuilderDraft {
  version: 1; name: string; inputSize: number | null; size: number;
  layers: DigitLayer[]; digits: string; activation: Activation;
}
export function validateBuilderDraft(value: unknown, budget: ResourceBudget): BuilderDraft {
  if (!value || typeof value !== 'object') throw new Error('Invalid unfinished draft.');
  const draft = value as BuilderDraft;
  if (draft.version !== 1 || typeof draft.name !== 'string' || !draft.name.trim() || draft.name.length > 100 || !ENTRY_SIZES.includes(draft.size as never) || !ACTIVATIONS.includes(draft.activation) || !Array.isArray(draft.layers) || typeof draft.digits !== 'string') throw new Error('Invalid unfinished draft.');
  const width = digitsForEntrySize(draft.size);
  const textLength = draft.digits.length + draft.layers.reduce((length, layer) => length + (typeof layer?.digits === 'string' ? layer.digits.length : 0), 0);
  if (draft.inputSize === null) {
    if (draft.layers.length || !/^\d*$/.test(draft.digits)) throw new Error('Invalid first-neuron draft.');
    if (Math.ceil(draft.digits.length / width) > SIMPLE_INPUT_SIZE) throw new Error(`The simple builder uses exactly ${SIMPLE_INPUT_SIZE} input weights before the first bias.`);
    preflightArchitecture([SIMPLE_INPUT_SIZE, 1], budget);
    if (textLength * 2 > budget.memoryBytes / 4) throw new Error('Unfinished draft exceeds the current memory budget.');
    return draft;
  }
  if (!Number.isSafeInteger(draft.inputSize) || draft.inputSize < 1) throw new Error('Invalid model input count in unfinished draft.');
  const sizes = [draft.inputSize];
  for (const layer of draft.layers) {
    if (!layer || typeof layer.digits !== 'string' || !ACTIVATIONS.includes(layer.activation)) throw new Error('Invalid draft layer.');
    const neurons = requireCompleteLayer(layer.digits, width, sizes[sizes.length - 1]);
    if (neurons > SIMPLE_MAX_HIDDEN_NEURONS) throw new Error(`A layer followed by another layer can have at most ${SIMPLE_MAX_HIDDEN_NEURONS} neurons.`);
    sizes.push(neurons);
  }
  const previous = sizes[sizes.length - 1];
  const progress = layerEntryProgress(draft.digits, width, previous);
  sizes.push(Math.max(1, Math.ceil((progress.numbers + (progress.partialDigits ? 1 : 0)) / (previous + 1))));
  preflightArchitecture(sizes, budget);
  if (textLength * 2 > budget.memoryBytes / 4) throw new Error('Unfinished draft exceeds the current memory budget.');
  return draft;
}
