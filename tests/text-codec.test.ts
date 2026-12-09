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
  normalizeTokenOutputs,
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

  it('decodes known outputs around unknown IDs without hiding either', () => {
    const result = decoder.decodeBestEffort([encoder.encode('hello')[0], 740050, encoder.encode('!')[0]]);
    expect(result.text).toBe('hello⟦740050⟧!');
    expect(result.unknownIds).toEqual([{ index: 1, id: 740050 }]);
    expect(() => decoder.decode([encoder.encode('hello')[0], 740050, encoder.encode('!')[0]])).toThrow(/Unknown token ID 740050/);
    const negative = decoder.decodeBestEffort([encoder.encode('hello')[0], -1, encoder.encode('!')[0]]);
    expect(negative.text).toBe('hello⟦-1⟧!');
    expect(negative.unknownIds).toEqual([{ index: 1, id: -1 }]);
    const manyUnknowns = decoder.decodeBestEffort(Array<number>(70).fill(740050));
    expect(manyUnknowns.unknownCount).toBe(70);
    expect(manyUnknowns.unknownIds).toHaveLength(64);
  });

  it('rounds network outputs to candidate IDs while keeping decoding strict', () => {
    const outputs = [104.512, 114.334, 110.267, 124.164, 110.487, 82.987];
    const ids = roundTokenOutputs(outputs);
    expect(ids).toEqual([105, 114, 110, 124, 110, 83]);
    expect(decoder.decode(ids)).toBe('aboutknowthenpleasethenwhen');
    expect(() => roundTokenOutputs([NaN])).toThrow(/finite numbers/);
    expect(() => roundTokenOutputs([Number.MAX_SAFE_INTEGER + 1])).toThrow(/safe integer/);
  });

  it('rounds, clamps low IDs, and wraps IDs above the vocabulary limit', () => {
    const limit = TEXT_VOCABULARY.length;
    const result = normalizeTokenOutputs([4.7, 0.4, -8, limit + 1, limit * 2 + 3, 740050, Number.MAX_VALUE]);
    expect(result.ids.slice(0, 5)).toEqual([5, 1, 1, 1, 3]);
    expect(result.ids[5]).toBe((((740050 - 1) % limit) + limit) % limit + 1);
    expect(result.ids[6]).toBeGreaterThanOrEqual(1);
    expect(result.ids[6]).toBeLessThanOrEqual(limit);
    expect(result.adjustmentCount).toBe(7);
    expect(result.adjustments.map(({ index, roundedId, tokenId }) => [index, roundedId, tokenId])).toEqual([
      [0, 5, 5], [1, 0, 1], [2, -8, 1], [3, limit + 1, 1], [4, limit * 2 + 3, 3],
      [5, 740050, result.ids[5]], [6, Number.MAX_VALUE, result.ids[6]],
    ]);
    const manyAdjustments = normalizeTokenOutputs(Array<number>(200).fill(limit + 1));
    expect(manyAdjustments.adjustmentCount).toBe(200);
    expect(manyAdjustments.adjustments).toHaveLength(64);
    expect(() => decoder.decode(result.ids)).not.toThrow();
    expect(() => normalizeTokenOutputs([Number.NaN])).toThrow(/finite numbers/);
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
