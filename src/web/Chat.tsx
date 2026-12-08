import { useEffect, useRef, useState, type FormEvent } from 'react';
export interface Message { role: 'user' | 'assistant'; text: string }
const suggestions = [
  ['Create a network', 'Create a neural network with 2 inputs, 3 hidden neurons, and 1 output.'],
  ['Randomize weights', 'Generate random weights.'],
  ['Run an input', 'Run the model with inputs 0.5 and 0.8.'],
  ['Explain the result', 'Explain how the output was calculated.'],
];

export function Chat({ messages, onSend, disabled, busy, dirty }: { messages: Message[]; onSend: (text: string) => Promise<void>; disabled: boolean; busy: boolean; dirty: boolean }) {
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [messages, busy]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!text.trim() || disabled) return;
    const command = text;
    setText('');
    await onSend(command);
  }
  return <aside className="chat-panel panel" aria-label="Chat">
    <div className="panel-heading"><div><span className="eyebrow">YOUR LOCAL ASSISTANT</span><h2>Build with words<span className="accent">.</span></h2></div><span className="tiny-badge">COMMANDS</span></div>
    <div className="chat-messages" role="log" aria-live="polite">
      {messages.map((message, i) => <article key={i} className={`message ${message.role}`}>
        <div className="message-author"><span className={`avatar ${message.role}`}>{message.role === 'assistant' ? 'N' : 'Y'}</span>{message.role === 'assistant' ? 'NumerAI' : 'You'}{message.role === 'assistant' && <span className="local-tag">LOCAL</span>}</div>
        <div className="message-text">{message.text}</div>
      </article>)}
      {busy && <div className="chat-working" role="status">Calculating locally…</div>}
      <div ref={end} />
    </div>
    <div className="chat-bottom">
      <div className="suggestions">{suggestions.map(([label, command]) => <button key={label} onClick={() => void onSend(command)} disabled={disabled}>{label}<span>↗</span></button>)}</div>
      <form onSubmit={submit}>
        <label htmlFor="chat-command" className="sr-only">Local command</label>
        <div className="composer"><textarea id="chat-command" rows={2} placeholder="Describe your next step…" maxLength={2000} value={text} disabled={disabled} onChange={event => setText(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} /><button className="send-button" aria-label="Send command" disabled={disabled || !text.trim()} type="submit">↑</button></div>
      </form>
      <div className="chat-footnote">{dirty ? 'Apply or discard model edits to use chat.' : <>Fixed local commands. <button className="text-button" disabled={disabled} onClick={() => void onSend('help')}>View supported commands</button></>}</div>
    </div>
  </aside>;
}
