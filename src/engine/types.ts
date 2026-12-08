export const ACTIVATIONS = ['relu', 'sigmoid', 'tanh', 'linear'] as const;
export type Activation = (typeof ACTIVATIONS)[number];

export interface DenseLayer {
  // One row per destination neuron, one column per source neuron.
  weights: number[][];
  biases: number[];
  activation: Activation;
}

export interface NetworkModel {
  version: 1;
  name: string;
  inputSize: number;
  layers: DenseLayer[];
}

export interface NeuronTrace {
  weights: number[];
  products: number[];
  weightedSum: number;
  bias: number;
  preActivation: number;
  output: number;
}

export interface LayerTrace {
  index: number;
  inputs: number[];
  activation: Activation;
  neurons: NeuronTrace[];
  outputs: number[];
}

export interface ExecutionTrace {
  inputs: number[];
  layers: LayerTrace[];
  outputs: number[];
}
