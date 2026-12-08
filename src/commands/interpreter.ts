import { addLayer, createNetwork, forward, parseModel, randomize, removeLayer, ACTIVATIONS, type Activation, type ExecutionTrace, type NetworkModel, type BudgetOptions } from '../engine/index.js';

export interface CommandContext { model: NetworkModel; execution: ExecutionTrace | null; budget?: BudgetOptions }
export interface CommandResult { message: string; model?: NetworkModel; execution?: ExecutionTrace; action?: 'export' }
/** Future providers implement this contract. No provider or network access is required by the local interpreter. */
export interface CommandAdapter { execute(text: string, context: CommandContext): CommandResult | Promise<CommandResult> }

export const COMMAND_HELP = [
  'Create a neural network with 2 inputs, 3 hidden neurons, and 1 output.',
  'Create a network with layers 2, 4, 3, 1.',
  'Generate random weights.',
  'Show me the weights.',
  'Change the activation function to ReLU.',
  'Change layer 2 activation to sigmoid.',
  'Run the model with inputs 0.5 and 0.8.',
  'Explain how the output was calculated.',
  'Add another hidden layer. (3 neurons by default)',
  'Add a hidden layer with 4 neurons.',
  'Remove layer 2.',
  'Save this model.',
];

export function parseInputs(text: string): number[] {
  const trimmed = text.trim().replace(/^\[/, '').replace(/\]$/, '');
  if (!trimmed) throw new Error('Enter numerical inputs separated by commas or "and".');
  const tokens = trimmed.split(/\s*(?:,|\band\b)\s*|\s+/i);
  if (tokens.some(token => !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(token)))
    throw new Error('Inputs must be finite numbers, separated by commas, spaces, or "and".');
  const values = tokens.map(Number);
  if (!values.every(Number.isFinite)) throw new Error('All inputs must be finite numbers.');
  return values;
}

const SMALL_NUMBERS: Record<string, number> = Object.fromEntries([
  ['zero', 0], ['one', 1], ['two', 2], ['three', 3], ['four', 4], ['five', 5], ['six', 6], ['seven', 7], ['eight', 8], ['nine', 9],
  ['ten', 10], ['eleven', 11], ['twelve', 12], ['thirteen', 13], ['fourteen', 14], ['fifteen', 15], ['sixteen', 16], ['seventeen', 17], ['eighteen', 18], ['nineteen', 19],
  ['twenty', 20], ['thirty', 30], ['forty', 40], ['fifty', 50], ['sixty', 60], ['seventy', 70], ['eighty', 80], ['ninety', 90],
]);
const ENGLISH_DIGIT = '(?:zero|one|two|three|four|five|six|seven|eight|nine)';
const ENGLISH_CARDINAL = `(?:${ENGLISH_DIGIT}|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?(?: (?:hundred|thousand))?`;
const ENGLISH_NUMBER = `(?:(?:negative|minus)\\s+)?(?:${ENGLISH_CARDINAL}(?:\\s+point\\s+${ENGLISH_DIGIT}(?:[ -]+${ENGLISH_DIGIT})*)?|(?:a\\s+)?(?:half|quarter))`;
const NUMERIC_VALUE = `[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?`;

function englishNumberValue(token: string): number {
  const negative = /^(?:negative|minus)\\s/.test(token);
  const body = token.replace(/^(?:(?:negative|minus)\\s+)?/, '').replace(/^(?:a\\s+)?/, '');
  if (body === 'half') return negative ? -.5 : .5;
  if (body === 'quarter') return negative ? -.25 : .25;
  const point = body.indexOf(' point ');
  if (point >= 0) {
    const integer = englishInteger(body.slice(0, point));
    const fraction = body.slice(point + 7).split(/[ -]+/).map(word => SMALL_NUMBERS[word]);
    if (!fraction.length || fraction.some(value => value === undefined || value > 9)) throw new Error('After “point,” say each decimal digit. For example, “zero point five.”');
    const result = Number(`${integer}.${fraction.join('')}`);
    return negative ? -result : result;
  }
  const value = englishInteger(body);
  return negative ? -value : value;
}

function englishInteger(text: string): number {
  const words = text.split(/[ -]+/).filter(Boolean);
  if (!words.length) throw new Error('Enter an input value.');
  const magnitude = words.findIndex(word => word === 'hundred' || word === 'thousand');
  if (magnitude < 0) {
    const tens = SMALL_NUMBERS[words[0]];
    if (tens === undefined) throw new Error(`I couldn't read “${text}” as a number.`);
    const unit = words[1] === undefined ? 0 : SMALL_NUMBERS[words[1]];
    if (unit === undefined || (words.length === 2 && tens < 20) || words.length > 2) throw new Error(`I couldn't read “${text}” as a number.`);
    return tens + unit;
  }
  const lead = englishInteger(words.slice(0, magnitude).join(' '));
  const scale = words[magnitude] === 'thousand' ? 1000 : 100;
  const remainder = words.slice(magnitude + 1);
  return lead * scale + (remainder.length ? englishInteger(remainder.join(' ')) : 0);
}

/** Reads values from common English input requests while leaving execution in the local engine. */
export function parseEnglishInputs(text: string): number[] {
  if (typeof text !== 'string' || text.length > 2000) throw new Error('Please keep input messages under 2,000 characters.');
  let source = text.trim().toLowerCase().replace(/[–—]/g, '-');
  if (!source) throw new Error('Tell me what input values to try, such as “Try 0.5 and 0.8.”');
  source = source
    .replace(/\b(?:the\s+)?(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\d+(?:st|nd|rd|th)?)\s+input\b/g, ' input')
    .replace(/\binput\s+(?:number\s+)?(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?=(?:is|equals?|=|:))/g, 'input');
  const numberPattern = new RegExp(`${NUMERIC_VALUE}|${ENGLISH_NUMBER}`, 'gi');
  const values: number[] = [];
  let end = 0;
  for (const match of source.matchAll(numberPattern)) {
    const token = match[0];
    const index = match.index ?? 0;
    if ((/[a-z\d.]/i.test(source[index - 1] ?? '') && !/\b(?:x|y)\s*$/.test(source.slice(0, index))) || /[a-z\d.]/i.test(source[index + token.length] ?? ''))
      throw new Error('Separate each number with a space, comma, or “and.” For example, “Try 0.5 and 0.8.”');
    const gap = source.slice(end, index).replace(/\b(?:please|try|run|execute|test|evaluate|feed|send|pass|put|use|using|with|on|for|as|input|inputs|number|numbers|value|values|the|my|model|network|it|this|that|first|second|third|fourth|fifth|sixth|one|two|is|are|was|were|equals?|and|then|each|into|through|zero|point)\b/g, '').replace(/[\s,;:[\](){}=!?.'"-]/g, '');
    if (gap) throw new Error(`Input values must be finite numbers. I couldn't interpret “${gap}.” Give values in order, such as “Try 0.5 and 0.8.”`);
    let value: number;
    if (/^(?:negative|minus|a\s+)?(?:half|quarter)|^(?:negative|minus)\s/i.test(token) || /[a-z]/i.test(token)) value = englishNumberValue(token);
    else value = Number(token);
    if (!Number.isFinite(value)) throw new Error('All inputs must be finite numbers.');
    values.push(value);
    end = index + token.length;
  }
  const tail = source.slice(end).replace(/\b(?:please|try|run|execute|test|evaluate|feed|send|pass|put|use|using|with|on|for|as|input|inputs|number|numbers|value|values|the|my|model|network|it|this|that|first|second|third|fourth|fifth|one|two|is|are|was|were|equals?|and|then|each|into|through|zero|point|please|calculate|compute|what|happens?|when|if|i|want|to|know|me|results?|outputs?)\b/g, '').replace(/[\s,;:[\](){}=!?.'"-]/g, '');
  if (tail) throw new Error(`Input values must be finite numbers. I couldn't interpret “${tail}.” Give values in order, such as “Try 0.5 and 0.8.”`);
  if (values.length === 0) throw new Error('I couldn’t find any input numbers. Try “Run this with 0.5 and 0.8.”');
  return values;
}

const format = (n: number) => Number(n.toPrecision(8)).toString();
export function explainExecution(trace: ExecutionTrace): string {
  return trace.layers.map(layer => `Layer ${layer.index + 1} (${layer.activation}):\n` +
    layer.neurons.map((n, i) => `  Neuron ${i + 1}: ${layer.inputs.map((input, j) => `(${format(input)} × ${format(n.weights[j])})`).join(' + ')} = ${format(n.weightedSum)}; + bias ${format(n.bias)} = ${format(n.preActivation)}; ${layer.activation} → ${format(n.output)}`).join('\n'))
    .join('\n\n') + `\n\nFinal output: [${trace.outputs.map(format).join(', ')}]`;
}

export class LocalCommandInterpreter implements CommandAdapter {
  execute(text: string, context: CommandContext): CommandResult {
    if (typeof text !== 'string' || text.length > 2000) throw new Error('Commands must contain at most 2,000 characters.');
    const command = text.trim().replace(/[.!?]+$/, '').toLowerCase();
    const { model, execution, budget } = context;
    if (/^(?:hi|hello|hey|good morning|good afternoon|good evening|thanks|thank you|how are you)$/.test(command))
      return { message: 'Hi! I’m ready to run your network. Tell me what values to try in English, for example, “Try 0.5 and 0.8” or “The first input is zero point five and the second is zero point eight.”' };
    if (/^(?:help|commands|what can you do|show (?:me )?(?:the )?commands)$/.test(command))
      return { message: `I interpret a fixed set of local commands. Try:\n\n${COMMAND_HELP.join('\n')}` };
    const architecture = command.match(/^create (?:a )?(?:neural )?network with (.+)$/);
    if (architecture) {
      let sizes: number[];
      const explicit = architecture[1].match(/^layers? ([\d,\s]+)$/);
      const described = architecture[1].match(/^(\d+) inputs?,? (?:(\d+) hidden neurons?,? (?:and )?)?(\d+) outputs?$/);
      if (explicit) sizes = parseInputs(explicit[1]);
      else if (described) sizes = [Number(described[1]), ...(described[2] ? [Number(described[2])] : []), Number(described[3])];
      else return { message: 'Use "Create a neural network with 2 inputs, 3 hidden neurons, and 1 output" or "Create a network with layers 2, 4, 3, 1".' };
      const next = createNetwork(sizes, `${sizes.join(' → ')} network`, budget);
      return { model: next, message: `Created ${sizes.join(' → ')} with zero weights and biases. Hidden layers use tanh; the output uses linear. Generate random weights or edit parameters before running.` };
    }
    if (/^(?:generate|initialize|randomize)(?: (?:the|all))? random weights$/.test(command) || /^(?:randomize|initialize)(?: (?:the|all))? weights$/.test(command))
      return { model: randomize(model, Math.random, budget), message: 'Initialized real weights with uniform Xavier values; biases are zero. These weights are random, not trained.' };
    if (/^(?:show|view)(?: me)?(?: the)? (?:weights|parameters|biases|model|architecture)$/.test(command))
      return { message: JSON.stringify(model, null, 2) };
    const activation = command.match(/^change (?:the )?activation(?: function)? to (relu|sigmoid|tanh|linear)$/);
    const layerActivation = command.match(/^change layer (\d+) activation(?: function)? to (relu|sigmoid|tanh|linear)$/);
    if (activation || layerActivation) {
      const next = parseModel(model, budget);
      const value = (activation?.[1] ?? layerActivation?.[2]) as Activation;
      const index = layerActivation ? Number(layerActivation[1]) - 1 : null;
      if (index !== null && !next.layers[index]) throw new Error(`Choose layer 1–${next.layers.length}.`);
      next.layers.forEach((layer, i) => { if (index === null || index === i) layer.activation = value; });
      return { model: next, message: `Changed ${index === null ? 'all layers' : `layer ${index + 1}`} to ${value}.` };
    }
    if (/^change .*activation/.test(command)) return { message: `Supported activations: ${ACTIVATIONS.join(', ')}. Use "Change the activation function to ReLU".` };
    const run = command.match(/^(?:(?:please )?(?:run|execute|try|test|evaluate|feed|use)(?: (?:the|this|my|current))?(?: (?:model|network|it))?(?: (?:through|with|using|on|inputs?|input values?))?|(?:please )?inputs? (?:are|is|=|:))\s*(.+)$/);
    const naturalRun = run ? run[1] : /^(?:(?:try|run|use|feed|send|pass|put|please)\b|[+-]?(?:\d|\.\d)|(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|quarter)\b)/.test(command) ? command : null;
    if (naturalRun) {
      let inputs: number[];
      try { inputs = parseEnglishInputs(naturalRun); }
      catch (error) { throw new Error(error instanceof Error ? error.message : 'Tell me what input values to try.'); }
      const result = forward(model, inputs, budget);
      return { execution: result, message: `Output: [${result.outputs.map(format).join(', ')}]\nComputed through ${result.layers.length} dense layers. Open Execution for the full calculation, or ask "Explain how the output was calculated".` };
    }
    if (/^(?:explain how (?:the )?output was calculated|explain (?:the )?(?:output|calculation|execution))$/.test(command))
      return { message: execution ? explainExecution(execution) : 'Run the current model first. Try "Run the model with inputs 0.5 and 0.8".' };
    const add = command.match(/^add (?:another|a)(?: hidden)? layer(?: with (\d+) neurons?)?$/);
    if (add) return { model: addLayer(model, Number(add[1] ?? 3), 'tanh', model.layers.length - 1, budget), message: `Added a hidden layer with ${add[1] ?? 3} neurons before the output. New parameters are zero; downstream weights are resized, preserving overlapping columns.` };
    const remove = command.match(/^remove layer (\d+)$/);
    if (remove) return { model: removeLayer(model, Number(remove[1]) - 1, budget), message: `Removed layer ${remove[1]} and resized downstream connections, preserving overlapping columns.` };
    if (/^(?:save|export)(?: (?:this|the))? model$/.test(command))
      return { action: 'export', message: 'Your current model is ready as a JSON download. Import the file to restore its exact architecture and parameters.' };
    return { message: 'I did not recognize that command. I support specific local commands, not arbitrary conversation. Type "help" for examples.' };
  }
}
