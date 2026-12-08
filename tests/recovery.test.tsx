// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { validateBuilderDraft, DRAFT_KEY } from '../src/web/draft.js';
import { resolveBudget } from '../src/engine/index.js';
import { RecoveryBoundary } from '../src/web/RecoveryBoundary.js';
afterEach(() => { cleanup(); localStorage.removeItem(DRAFT_KEY); });
describe('unfinished-draft recovery', () => {
  const draft = { version: 1, name: 'Unfinished', inputSize: 2, size: 8, layers: [{ digits: '500250100', activation: 'relu' }], digits: '600', activation: 'linear' };
  it('preserves an incomplete next neuron so its missing bias remains guarded after reload', () => {
    expect(validateBuilderDraft(JSON.parse(JSON.stringify(draft)), resolveBudget())).toEqual(draft);
  });
  it('rejects corrupted dimensions, invalid digits, activations, and over-budget drafts', () => {
    for (const invalid of [null, { ...draft, inputSize: 0 }, { ...draft, digits: 'abc' }, { ...draft, activation: 'invalid' }, { ...draft, size: 10 }, { ...draft, layers: [{ digits: '500', activation: 'relu' }] }]) expect(() => validateBuilderDraft(invalid, resolveBudget())).toThrow();
    expect(() => validateBuilderDraft(draft, resolveBudget({ maxParameters: 1 }))).toThrow('parameter budget');
  });
  it('shows a recovery screen instead of a blank app and preserves stored work', () => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    function Broken(): never { throw new Error('Simulated rendering failure'); }
    try {
      render(<RecoveryBoundary><Broken /></RecoveryBoundary>);
      expect(screen.getByRole('button', { name: 'Reload NumerAI' })).toBeTruthy();
      expect(JSON.parse(localStorage.getItem(DRAFT_KEY)!)).toEqual(draft);
    } finally { errors.mockRestore(); }
  });
});
