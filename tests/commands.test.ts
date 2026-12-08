import { describe, expect, it } from 'vitest';
import { createNetwork, forward } from '../src/engine/index.js';
import { LocalCommandInterpreter, parseInputs } from '../src/commands/interpreter.js';

const interpreter = new LocalCommandInterpreter();
const context = () => ({ model: createNetwork([2, 3, 1]), execution: null });
describe('local command interpreter', () => {
  it('creates the advertised architecture and supports multiple hidden layers', () => {
    const result = interpreter.execute('Create a neural network with 2 inputs, 3 hidden neurons, and 1 output.', context());
    expect(result.model?.inputSize).toBe(2);
    expect(result.model?.layers.map(layer => layer.weights.length)).toEqual([3, 1]);
    expect(interpreter.execute('Create a network with layers 2, 4, 3, 1.', context()).model?.layers.map(layer => layer.weights.length)).toEqual([4, 3, 1]);
  });
  it('randomizes, shows actual parameters, and changes real activations', () => {
    const initial = context();
    const randomized = interpreter.execute('Generate random weights.', initial).model!;
    expect(randomized.layers[0].weights.flat().some(n => n !== 0)).toBe(true);
    expect(JSON.parse(interpreter.execute('Show me the weights.', { ...initial, model: randomized }).message)).toEqual(randomized);
    expect(interpreter.execute('Change the activation function to ReLU.', initial).model?.layers.every(layer => layer.activation === 'relu')).toBe(true);
    const next = interpreter.execute('Change layer 2 activation to sigmoid.', initial).model!;
    expect(next.layers[0].activation).toBe('tanh');
    expect(next.layers[1].activation).toBe('sigmoid');
    expect(() => interpreter.execute('Change layer 0 activation to tanh.', initial)).toThrow('Choose layer');
  });
  it('runs actual numerical inputs and explains the recorded calculation', () => {
    const model = createNetwork([2, 1]); model.layers[0].weights[0] = [2, 3]; model.layers[0].biases[0] = 1;
    const result = interpreter.execute('Run the model with inputs 0.5 and 0.8.', { model, execution: null });
    expect(result.execution?.outputs).toEqual([4.4]);
    expect(result.message).toContain('4.4');
    const explanation = interpreter.execute('Explain how the output was calculated.', { model, execution: result.execution! }).message;
    expect(explanation).toContain('(0.5 × 2) + (0.8 × 3)');
    expect(explanation).toContain('+ bias 1 = 4.4');
    expect(explanation).toContain('linear → 4.4');
    expect(interpreter.execute('Explain the output.', { model, execution: null }).message).toContain('Run the current model first');
  });
  it('adds and removes layers and requests a JSON export', () => {
    expect(interpreter.execute('Add another hidden layer.', context()).model?.layers.map(layer => layer.weights.length)).toEqual([3, 3, 1]);
    expect(interpreter.execute('Add a hidden layer with 4 neurons.', context()).model?.layers.map(layer => layer.weights.length)).toEqual([3, 4, 1]);
    expect(interpreter.execute('Remove layer 1.', context()).model?.layers).toHaveLength(1);
    expect(interpreter.execute('Save this model.', context()).action).toBe('export');
  });
  it('rejects unsupported language honestly and gives actionable help', () => {
    expect(interpreter.execute('Tell me a joke', context()).message).toContain('did not recognize');
    expect(interpreter.execute('help', context()).message).toContain('fixed set');
    expect(interpreter.execute('Create a network with magic.', context()).model).toBeUndefined();
    expect(interpreter.execute('Change the activation to softmax.', context()).model).toBeUndefined();
    expect(() => interpreter.execute('Run the model with inputs cat and dog.', context())).toThrow('finite numbers');
    expect(() => interpreter.execute('x'.repeat(2001), context())).toThrow('2,000');
  });
  it('accepts decimal and scientific inputs while rejecting partial tokens', () => {
    expect(parseInputs('[-0.5, .8, 1e-3]')).toEqual([-.5, .8, .001]);
    expect(parseInputs('0.5 0.8')).toEqual([.5, .8]);
    for (const value of ['', '1,,2', '0.5cats', 'Infinity', '0x10', '1e999']) expect(() => parseInputs(value)).toThrow();
  });
  it('matches the engine output without mutating the model', () => {
    const initial = context(); const snapshot = structuredClone(initial.model);
    expect(interpreter.execute('Run the model with inputs 0.5 and 0.8', initial).execution).toEqual(forward(initial.model, [.5, .8]));
    expect(initial.model).toEqual(snapshot);
  });
});
