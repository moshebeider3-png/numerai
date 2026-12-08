/** Fixed-width fractional entry: 123456 with width 3 means [0.123, 0.456]. */
export function parseDigitStream(digits: string, groupSize: number, expectedCount?: number): number[] {
  if (!Number.isInteger(groupSize) || groupSize < 1 || groupSize > 12)
    throw new Error('Choose 1–12 digits per number.');
  if (!/^\d+$/.test(digits)) throw new Error('Enter digits 0–9 only, without decimal points or separators.');
  if (digits.length % groupSize !== 0) throw new Error(`Complete each group of ${groupSize} digits.`);
  const count = digits.length / groupSize;
  if (expectedCount !== undefined && count !== expectedCount)
    throw new Error(`Expected ${expectedCount} numbers (${expectedCount * groupSize} digits). Received ${count}.`);
  return Array.from({ length: count }, (_, i) => Number(`0.${digits.slice(i * groupSize, (i + 1) * groupSize)}`));
}
