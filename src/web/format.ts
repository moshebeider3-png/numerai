export function displayNumber(value: number, digits = 7): string {
  return Number(value.toPrecision(digits)).toString();
}
