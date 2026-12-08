import { useEffect, useRef, useState } from 'react';
import { parseDigitStream } from '../engine/index.js';

export function DigitEntry({ count, disabled, label, actionLabel, onApply, onAdvance }: { count: number; disabled: boolean; label: string; actionLabel: string; onApply: (values: number[]) => void; onAdvance?: () => void }) {
  const [groupSize, setGroupSize] = useState(3);
  const [digits, setDigits] = useState<string[]>(Array(count).fill('') as string[]);
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  const fields = useRef<(HTMLInputElement | null)[]>([]);
  const pendingFocus = useRef<number | null>(null);
  useEffect(() => { if (pendingFocus.current !== null) { fields.current[pendingFocus.current]?.focus(); pendingFocus.current = null; } }, [page]);
  const completed = digits.filter(value => value.length === groupSize).length;
  function insert(index: number, text: string) {
    if (!/^\d*$/.test(text)) { setError('Use digits 0–9 only. The 0. prefix is already provided.'); return; }
    if (text.length > (count - index) * groupSize) { setError(`Only ${(count - index) * groupSize} digits fit from this position.`); return; }
    const next = [...digits];
    const chunks = Math.max(1, Math.ceil(text.length / groupSize));
    for (let i = 0; i < chunks; i++) next[index + i] = text.slice(i * groupSize, (i + 1) * groupSize);
    setDigits(next); setError('');
    if (text.length >= groupSize) {
      const target = Math.min(count - 1, index + Math.floor(text.length / groupSize));
      if (Math.floor(target / 32) !== page) { pendingFocus.current = target; setPage(Math.floor(target / 32)); }
      else fields.current[target]?.focus();
    }
  }
  function apply(advance = false) {
    if (completed !== count) { setError(`Complete all ${count} numbers before ${advance ? 'proceeding to the next layer' : 'submitting'}.`); return; }
    try { onApply(parseDigitStream(digits.join(''), groupSize, count)); setError(''); if (advance) onAdvance?.(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Invalid digit stream.'); }
  }
  return <div className="digit-entry">
    <div className="digit-entry-heading"><strong>{label}</strong><label>Digits per number<select aria-label={`${label} digits per number`} value={groupSize} disabled={disabled} onChange={event => { setGroupSize(Number(event.target.value)); setDigits(Array(count).fill('') as string[]); setError(''); }}>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label></div>
    <div className="digit-fields">{Array.from({ length: Math.min(32, count - page * 32) }, (_, offset) => { const i = page * 32 + offset; return <div className="digit-field" key={i}><small>{i + 1}</small><span>0.</span><input ref={element => { fields.current[i] = element; }} aria-label={`${label} number ${i + 1} fractional digits`} autoComplete="off" spellCheck={false} inputMode="numeric" disabled={disabled} value={digits[i]} placeholder={'0'.repeat(groupSize)} style={{ width: `${groupSize + 1}ch` }} onChange={event => insert(i, event.target.value)} onPaste={event => { event.preventDefault(); insert(i, event.clipboardData.getData('text').trim()); }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); apply(!!onAdvance); } else if (event.key === 'Backspace' && !digits[i] && i > 0) fields.current[i - 1]?.focus(); }} /></div>; })}</div>
    {count > 32 && <div className="pagination"><span>Numbers {page * 32 + 1}–{Math.min(count, (page + 1) * 32)} of {count}</span><button disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button><button disabled={(page + 1) * 32 >= count} onClick={() => setPage(page + 1)}>Next</button></div>}
    <div className="digit-entry-footer"><span className="helper-text">{completed}/{count} complete · Auto-advance every {groupSize} digits.<br />Paste a digit stream to fill consecutive numbers. Leading zeros are preserved.<br />{onAdvance ? 'Press Enter to fill this layer and proceed to the next layer.' : 'Press Enter to submit the completed numbers.'}</span><button className="primary-button" disabled={disabled || completed !== count} onClick={() => apply()}>{actionLabel}</button></div>
    {error && <div className="error-box" role="alert">{error}</div>}
  </div>;
}
