import { describe, expect, it } from 'vitest';
import {
  CHARACTER_ID_BASE,
  TEXT_CODEC_FORMAT,
  TEXT_VOCABULARY,
  TEXT_VOCABULARY_VERSION,
  TextDecoder,
  TextEncoder,
  createNetwork,
  forward,
  lookupTokenEmbeddings,
  parseTokenIdSequence,
  roundTokenOutputs,
} from '../src/engine/index.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

describe('lossless NumerAI text vocabulary codec', () => {
  it.each([
    ['empty string', ''],
    ['single word', 'hello'],
    ['capitalization and punctuation', 'Hello, world!'],
    ['numbers', 'There are 42 items, 3.14 each.'],
    ['multiple paragraphs', 'First paragraph.\n\nSecond paragraph:\nwith a new line.'],
    ['special characters', 'Symbols: #$%&*+=<>/\\ ~ ` @'],
    ['Unicode', 'Café, naïve; 日本語; Ελληνικά; 😀👍🏽'],
    ['combining marks', 'e\u0301 and n\u0303'],
    ['unpaired UTF-16 surrogates', 'before \uD800 middle \uDC00 after'],
    ['tabs and unusual whitespace', 'one\ttwo\r\nthree\u00a0four'],
  ])('round-trips %s exactly', (_name, text) => {
    expect(decoder.decode(encoder.encode(text))).toBe(text);
  });

  it('is deterministic and gives known vocabulary tokens stable one-based IDs', () => {
    const helloId = TEXT_VOCABULARY.indexOf('hello') + 1;
    expect(helloId).toBeGreaterThan(0);
    expect(encoder.encode('hello')).toEqual([helloId]);
    expect(encoder.encode('hello')).toEqual(encoder.encode('hello'));
    expect(TEXT_VOCABULARY_VERSION).toBe(1);
  });

  it('uses a deterministic UTF-16 fallback for unknown words and characters', () => {
    const unknown = 'qzx';
    expect(encoder.encode(unknown)).toEqual([...unknown].map(character => CHARACTER_ID_BASE + character.charCodeAt(0)));
    expect(decoder.decode(encoder.encode(unknown))).toBe(unknown);
  });

  it('parses comma-separated IDs, JSON arrays, and versioned exports', () => {
    const ids = encoder.encode('Hello, world!');
    const exported = JSON.stringify({ format: TEXT_CODEC_FORMAT, vocabularyVersion: TEXT_VOCABULARY_VERSION, ids });
    expect(parseTokenIdSequence(ids.join(', '))).toEqual(ids);
    expect(parseTokenIdSequence(JSON.stringify(ids))).toEqual(ids);
    expect(parseTokenIdSequence(exported)).toEqual(ids);
    expect(decoder.decode(parseTokenIdSequence(exported))).toBe('Hello, world!');
  });

  it('rejects fractional, negative, unsafe, unknown, and wrong-version IDs', () => {
    expect(() => decoder.decode([1.5])).toThrow(/Invalid token ID/);
    expect(() => decoder.decode([-1])).toThrow(/Invalid token ID/);
    expect(() => decoder.decode([Number.MAX_SAFE_INTEGER + 1])).toThrow(/Invalid token ID/);
    expect(() => decoder.decode([0])).toThrow(/Unknown token ID/);
    expect(() => parseTokenIdSequence('1, 2.5, 3')).toThrow(/non-negative safe integer/);
    expect(() => parseTokenIdSequence(JSON.stringify({ format: TEXT_CODEC_FORMAT, vocabularyVersion: 99, ids: [] }))).toThrow(/unsupported vocabulary version/);
  });

  it('rounds network outputs to candidate IDs while keeping decoding strict', () => {
    const outputs = [104.512, 114.334, 110.267, 124.164, 110.487, 82.987];
    const ids = roundTokenOutputs(outputs);
    expect(ids).toEqual([105, 114, 110, 124, 110, 83]);
    expect(decoder.decode(ids)).toBe('aboutknowthenpleasethenwhen');
    expect(() => roundTokenOutputs([NaN])).toThrow(/finite numbers/);
    expect(() => roundTokenOutputs([Number.MAX_SAFE_INTEGER + 1])).toThrow(/safe integer/);
  });

  it('round-trips a message through an identity NumerAI network and back to English', () => {
    const original = 'Hello, world!';
    const ids = encoder.encode(original);
    const model = createNetwork([ids.length, ids.length], 'Token identity');
    model.layers[0] = {
      weights: ids.map((_, row) => ids.map((__, column) => row === column ? 1 : 0)),
      biases: ids.map(() => 0),
      activation: 'linear',
    };
    const output = forward(model, ids).outputs;
    expect(decoder.decode(output)).toBe(original);
  });

  it('looks up caller-supplied optional embeddings without training or modifying them', () => {
    const embeddings = new Map<number, readonly number[]>([[2, [0.1, 0.2]], [7, [-0.4, 0.8]]]);
    expect(lookupTokenEmbeddings([2, 7], embeddings)).toEqual([[0.1, 0.2], [-0.4, 0.8]]);
    expect(embeddings.get(2)).toEqual([0.1, 0.2]);
    expect(() => lookupTokenEmbeddings([3], embeddings)).toThrow(/No embedding/);
    expect(() => lookupTokenEmbeddings([2, 8], new Map([[2, [1]], [8, [1, 2]]]))).toThrow(/same dimension/);
  });
});
