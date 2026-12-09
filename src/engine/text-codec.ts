/**
 * Stable, lossless character/word vocabulary used by NumerAI's text codec.
 * IDs 1..VOCABULARY.length are assigned by list order. IDs at CHARACTER_ID_BASE
 * plus a UTF-16 code unit provide an exact fallback for every JavaScript string.
 */
export const TEXT_CODEC_FORMAT = 'numerai-token-ids';
export const TEXT_VOCABULARY_VERSION = 1;
export const CHARACTER_ID_BASE = 0x110000;

export interface UnknownTokenId {
  index: number;
  id: number;
}

export interface BestEffortDecodeResult {
  /** Known tokens and character fallbacks are decoded; unknown IDs appear as ⟦ID⟧. */
  text: string;
  unknownCount: number;
  /** The first 64 unknowns, enough to diagnose output without allocating one object per error. */
  unknownIds: UnknownTokenId[];
}

export interface TokenOutputAdjustment {
  index: number;
  value: number;
  roundedId: number;
  tokenId: number;
}

export interface NormalizedTokenOutputs {
  ids: number[];
  adjustmentCount: number;
  /** First 64 adjustment records, to bound diagnostic memory for large outputs. */
  adjustments: TokenOutputAdjustment[];
}

export const TEXT_VOCABULARY = Object.freeze([
  ' ', '\n', '\r', '\t', '.', ',', '!', '?', ';', ':', "'", '"', '(', ')', '[', ']', '{', '}', '-', '—', '–', '…', '/', '\\', '@', '#', '$', '%', '&', '*', '+', '=', '<', '>', '_', '`', '~',
  'a', 'A', 'I', 'i', 'the', 'The', 'and', 'And', 'to', 'of', 'in', 'is', 'you', 'You', 'that', 'it', 'for', 'on', 'with', 'as', 'are', 'this', 'be', 'or', 'at', 'from', 'by', 'an', 'was', 'your', 'have', 'has', 'not', 'we', 'they', 'he', 'she', 'his', 'her', 'my', 'their', 'our', 'what', 'which', 'who', 'when', 'where', 'how', 'why', 'can', 'will', 'would', 'could', 'should', 'do', 'does', 'did', 'if', 'no', 'yes', 'but', 'all', 'there', 'one', 'two', 'more', 'some', 'about', 'up', 'out', 'so', 'than', 'then', 'into', 'just', 'like', 'know', 'make', 'time', 'people', 'good', 'new', 'first', 'after', 'other', 'also', 'please', 'hello', 'Hello', 'hi', 'Hi', 'hey', 'Hey', 'thanks', 'Thank', 'thank', 'sorry', 'help', 'model', 'network', 'number', 'numbers', 'text', 'English', 'english', 'NumerAI', 'AI', 'OK', 'okay', 'world', 'World', 'isn’t', "isn't", 'don’t', "don't", 'can’t', "can't", 'I’m', "I'm", 'you’re', "you're", 'we’re', "we're", 'it’s', "it's", 'that’s', "that's",
] as const);

const tokenToId = new Map<string, number>();
const idToToken = new Map<number, string>();
for (let index = 0; index < TEXT_VOCABULARY.length; index++) {
  const token = TEXT_VOCABULARY[index];
  if (tokenToId.has(token)) throw new Error(`Duplicate token in NumerAI vocabulary: ${token}`);
  const id = index + 1;
  tokenToId.set(token, id);
  idToToken.set(id, token);
}

const TOKEN_PATTERN = /[\p{L}\p{N}_]+(?:['’][\p{L}\p{N}_]+)*|\s+|[^\s\p{L}\p{N}_]/gu;

/** Tokenizes English text while retaining exact whitespace, casing, and punctuation. */
export class TextEncoder {
  encode(text: string): number[] {
    if (typeof text !== 'string') throw new Error('Text to encode must be a string.');
    const tokens = text.match(TOKEN_PATTERN) ?? [];
    if (tokens.join('') !== text) throw new Error('The text contains a character the tokenizer could not preserve.');
    const ids: number[] = [];
    for (const token of tokens) {
      const known = tokenToId.get(token);
      if (known !== undefined) ids.push(known);
      else for (let index = 0; index < token.length; index++) ids.push(CHARACTER_ID_BASE + token.charCodeAt(index));
    }
    return ids;
  }
}

/** Reconstructs original UTF-16 strings from stable vocabulary and fallback IDs. */
export class TextDecoder {
  decode(ids: readonly number[]): string {
    if (!Array.isArray(ids)) throw new Error('Token IDs must be an array.');
    let text = '';
    for (const id of ids) {
      if (!Number.isSafeInteger(id) || id < 0) throw new Error(`Invalid token ID: ${String(id)}.`);
      const token = idToToken.get(id);
      if (token !== undefined) text += token;
      else if (id >= CHARACTER_ID_BASE && id < CHARACTER_ID_BASE + 0x10000) text += String.fromCharCode(id - CHARACTER_ID_BASE);
      else throw new Error(`Unknown token ID ${id}. Check that the sequence uses NumerAI vocabulary version ${TEXT_VOCABULARY_VERSION}.`);
    }
    return text;
  }

  /** Decodes every recognized ID and marks unknown IDs, retaining their positions. */
  decodeBestEffort(ids: readonly number[]): BestEffortDecodeResult {
    if (!Array.isArray(ids)) throw new Error('Token IDs must be an array.');
    let text = '';
    const unknownIds: UnknownTokenId[] = [];
    let unknownCount = 0;
    for (let index = 0; index < ids.length; index++) {
      const id = ids[index];
      if (!Number.isSafeInteger(id)) throw new Error(`Invalid token ID: ${String(id)}.`);
      const token = idToToken.get(id);
      if (token !== undefined) text += token;
      else if (id >= CHARACTER_ID_BASE && id < CHARACTER_ID_BASE + 0x10000) text += String.fromCharCode(id - CHARACTER_ID_BASE);
      else {
        unknownCount++;
        if (unknownIds.length < 64) unknownIds.push({ index, id });
        text += `⟦${id}⟧`;
      }
    }
    return { text, unknownCount, unknownIds };
  }
}

/** Rounds neural-network values to candidate token IDs without changing the decoder's strict validation. */
export function roundTokenOutputs(outputs: readonly number[]): number[] {
  if (!Array.isArray(outputs) || outputs.some(value => !Number.isFinite(value)))
    throw new Error('Network outputs must be finite numbers before rounding.');
  const ids = outputs.map(value => Math.round(value));
  if (ids.some(id => !Number.isSafeInteger(id))) throw new Error('A rounded network output is outside the safe integer range.');
  return ids;
}

/**
 * Rounds network outputs to the nearest integer token ID, clamps IDs below 1,
 * and wraps IDs above the vocabulary limit back into its 1-based range.
 * For example, with a limit of 500, 501 maps to 1 and 1203 maps to 203.
 */
export function normalizeTokenOutputs(outputs: readonly number[]): NormalizedTokenOutputs {
  if (!Array.isArray(outputs) || outputs.some(value => !Number.isFinite(value)))
    throw new Error('Network outputs must be finite numbers before token normalization.');

  const limit = TEXT_VOCABULARY.length;
  const detailLimit = 64;
  const adjustments: TokenOutputAdjustment[] = [];
  let adjustmentCount = 0;
  const ids = outputs.map((value, index) => {
    const roundedId = Math.round(value);
    const tokenId = roundedId < 1
      ? 1
      : roundedId > limit
        ? (((roundedId - 1) % limit) + limit) % limit + 1
        : roundedId;
    if (tokenId !== value) {
      adjustmentCount++;
      if (adjustments.length < detailLimit) adjustments.push({ index, value, roundedId, tokenId });
    }
    return tokenId;
  });
  return { ids, adjustmentCount, adjustments };
}

/** Parses copied IDs or a NumerAI token-sequence JSON export for decoding. */
export function parseTokenIdSequence(source: string): number[] {
  if (typeof source !== 'string') throw new Error('Token IDs must be provided as text.');
  const text = source.trim();
  if (!text) return [];
  let values: unknown;
  if (text.startsWith('[') || text.startsWith('{')) {
    try { values = JSON.parse(text); } catch { throw new Error('Enter valid JSON or a list of token IDs separated by commas or spaces.'); }
    if (!Array.isArray(values)) {
      if (typeof values !== 'object' || values === null || (values as { format?: unknown }).format !== TEXT_CODEC_FORMAT)
        throw new Error(`JSON exports must use the “${TEXT_CODEC_FORMAT}” format.`);
      if ((values as { vocabularyVersion?: unknown }).vocabularyVersion !== TEXT_VOCABULARY_VERSION)
        throw new Error(`This export uses an unsupported vocabulary version. Expected version ${TEXT_VOCABULARY_VERSION}.`);
      values = (values as { ids?: unknown }).ids;
    }
  } else {
    const parts = text.split(/[\s,]+/);
    values = parts.map(part => part === '' ? Number.NaN : Number(part));
  }
  if (!Array.isArray(values) || !values.every(value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0))
    throw new Error('Every token ID must be a non-negative safe integer.');
  return values as number[];
}

/**
 * Optional, fixed lookup layer for caller-supplied embeddings. NumerAI does not
 * train this table; token IDs remain distinct from embedding vectors.
 */
export function lookupTokenEmbeddings(ids: readonly number[], table: ReadonlyMap<number, readonly number[]>): number[][] {
  if (!(table instanceof Map)) throw new Error('Embeddings must be supplied as a Map from token IDs to vectors.');
  let dimension: number | undefined;
  return ids.map(id => {
    if (!Number.isSafeInteger(id) || id < 0) throw new Error(`Invalid token ID: ${String(id)}.`);
    const vector = table.get(id);
    if (!vector) throw new Error(`No embedding is defined for token ID ${id}.`);
    if (dimension === undefined) dimension = vector.length;
    if (vector.length === 0 || vector.length !== dimension || !vector.every(Number.isFinite))
      throw new Error('Embedding vectors must be non-empty, finite, and have the same dimension.');
    return [...vector];
  });
}
