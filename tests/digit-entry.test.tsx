// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { DigitEntry } from '../src/web/DigitEntry.js';
import { ModelEditor } from '../src/web/ModelEditor.js';
import { createNetwork, resolveBudget } from '../src/engine/index.js';

afterEach(cleanup);
describe('fractional digit entry in the studio', () => {
  it('automatically advances after x digits and submits actual fractional values', async () => {
    const apply = vi.fn(); const user = userEvent.setup();
    render(<DigitEntry count={3} disabled={false} label="Weights" actionLabel="Fill" onApply={apply} />);
    const fields = screen.getAllByRole('textbox');
    await user.click(fields[0]); await user.keyboard('123');
    expect(document.activeElement).toBe(fields[1]);
    await user.keyboard('005'); expect(document.activeElement).toBe(fields[2]);
    await user.keyboard('800'); await user.click(screen.getByRole('button', { name: 'Fill' }));
    expect(apply).toHaveBeenCalledWith([.123, .005, .8]);
  });
  it('distributes pasted digits and supports a chosen group size', async () => {
    const apply = vi.fn(); const user = userEvent.setup();
    render(<DigitEntry count={2} disabled={false} label="Inputs" actionLabel="Run" onApply={apply} />);
    await user.selectOptions(screen.getByRole('combobox'), '2');
    await user.click(screen.getAllByRole('textbox')[0]); await user.paste('0580');
    expect((screen.getAllByRole('textbox')[1] as HTMLInputElement).value).toBe('80');
    await user.click(screen.getByRole('button', { name: 'Run' }));
    expect(apply).toHaveBeenCalledWith([.05, .8]);
  });
  it('prevents incomplete, non-digit, and overflowing input from being applied', async () => {
    const apply = vi.fn(); const user = userEvent.setup();
    render(<DigitEntry count={2} disabled={false} label="Inputs" actionLabel="Run" onApply={apply} />);
    await user.click(screen.getAllByRole('textbox')[0]); await user.paste('12345');
    expect((screen.getByRole('button', { name: 'Run' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getAllByRole('textbox')[0]); await user.paste('0.123');
    expect(screen.getByRole('alert').textContent).toContain('digits 0–9');
    await user.paste('1234567'); expect(screen.getByRole('alert').textContent).toContain('Only 6');
    expect(apply).not.toHaveBeenCalled();
  });
  it('fills a complete layer and advances with Enter, while blocking incomplete layers', async () => {
    const apply = vi.fn(); const advance = vi.fn(); const user = userEvent.setup();
    render(<DigitEntry count={2} disabled={false} label="Weights" actionLabel="Fill" onApply={apply} onAdvance={advance} />);
    await user.click(screen.getAllByRole('textbox')[0]); await user.keyboard('123{Enter}');
    expect(screen.getByRole('alert').textContent).toContain('Complete all 2 numbers');
    expect(advance).not.toHaveBeenCalled();
    await user.keyboard('456{Enter}');
    expect(apply).toHaveBeenCalledWith([.123, .456]); expect(advance).toHaveBeenCalledOnce();
  });
  it('moves the real model editor to the next layer with Enter and preserves the entered weights', async () => {
    const apply = vi.fn().mockResolvedValue(true); const user = userEvent.setup();
    render(<ModelEditor model={createNetwork([2, 3, 1])} budget={resolveBudget()} busy={false} onApply={apply} onDirty={() => {}} />);
    await user.click(screen.getByRole('textbox', { name: 'Weight digits number 1 fractional digits' }));
    await user.paste('100200300400500600'); await user.keyboard('{Enter}');
    expect(screen.getByRole('tab', { name: /L2/ }).getAttribute('aria-selected')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Apply changes' }));
    expect(apply.mock.calls[0][0].layers[0].weights).toEqual([[.1, .2], [.3, .4], [.5, .6]]);
  });
});
