import { Fragment, useEffect, useRef, useState } from 'react';
import { useAction, useMutation, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import toast from 'react-hot-toast';
import { api } from '../../convex/_generated/api';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from '../context/NavigationContext';
import { errText } from '../lib/errors';
import { useDatePrefs } from '../lib/datePrefs';
import { openRecord } from '../lib/find';
import EmojiIcon from './EmojiIcon';

type Reply = FunctionReturnType<typeof api.assistant.ask>;
type Msg = { role: 'user'; text: string } | ({ role: 'assistant' } & Partial<Reply> & { answer: string });
type Decided = Record<string, { text: string; page?: string }>;

const STARTERS = ['What is running low?', 'What expires in the next 30 days?', 'What is booked this week?', 'Which samples are checked out?'];

/** The answer as text with **bold** and [n] links to records. Built from React nodes, so nothing in a record can run as HTML. */
function Answer({ reply, onOpen }: { reply: { answer: string; links?: Reply['links'] }; onOpen: (l: Reply['links'][number]) => void }) {
  return <>{reply.answer.split(/(\*\*.+?\*\*|\[\d+\])/g).map((part, i) => {
    const n = /^\[(\d+)\]$/.exec(part)?.[1];
    const link = n && reply.links?.find((l) => l.n === Number(n));
    if (link) return <button key={i} type="button" className="chat-ref" title={`${link.type}: ${link.title}. ${link.line}`} aria-label={`Open ${link.type} ${link.title}`} onClick={() => onOpen(link)}>{link.n}</button>;
    if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
    return <Fragment key={i}>{part}</Fragment>;
  })}</>;
}

export function AIChatPanel({ onClose, onOpenManager }: { onClose: () => void; onOpenManager?: () => void }) {
  const { token } = useAuth();
  const navigate = useNavigate();
  const [{ tz }] = useDatePrefs();
  const status = useQuery(api.assistant.status, token ? { token } : 'skip');
  const ask = useAction(api.assistant.ask);
  const approve = useMutation(api.assistant.approve);
  const dismiss = useMutation(api.assistant.dismiss);
  const setOutside = useMutation(api.assistant.setOutside);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [decided, setDecided] = useState<Decided>({});
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { bottomRef.current?.scrollIntoView({ block: 'end' }); }, [messages, busy]);
  useEffect(() => { inputRef.current?.focus(); }, []);

  async function send(text: string) {
    const question = text.trim();
    if (!question || busy) return;
    const earlier = messages.flatMap((m) => (m.role === 'user' ? [m.text] : [])).slice(-3);
    setInput('');
    setMessages((m) => [...m, { role: 'user', text: question }]);
    setBusy(true);
    try {
      const reply = await ask({ token: token!, question, tz, earlier });
      setMessages((m) => [...m, { role: 'assistant', ...reply }]);
    } catch (e) {
      setMessages((m) => [...m, { role: 'assistant', answer: errText(e) }]);
    } finally { setBusy(false); }
  }
  async function decide(id: Reply['actions'][number]['id'], yes: boolean) {
    setBusy(true);
    try {
      const done = yes ? await approve({ token: token!, id }) : (await dismiss({ token: token!, id }), { text: 'Dismissed. Nothing changed.' });
      setDecided((d) => ({ ...d, [id]: done }));
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  }
  async function allow(on: boolean) {
    const ask = `Let the assistant use ${status?.provider}? Questions and the matching records (names of items and samples, amounts, places, dates) will be sent to ${status?.provider} to write the answer. Lab members’ names and email addresses are replaced first. You can turn this off here at any time.`;
    if (on && !confirm(ask)) return;
    try { await setOutside({ token: token!, on }); toast.success(on ? `The assistant now uses ${status?.provider}` : 'The assistant now answers inside LabOS only'); } catch (e) { toast.error(errText(e)); }
  }

  const usesAi = status && (status.local || (status.outside && status.provider));
  return (
    <section className="chat-panel" aria-label="LabOS assistant">
      <header className="chat-head">
        <EmojiIcon glyph="🤖" />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14 }}>Lab assistant</div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Answers from your lab’s records. Changes nothing without your OK.</div>
        </div>
        {onOpenManager && <button type="button" className="btn btn-sm btn-secondary" onClick={onOpenManager}>Briefing</button>}
        <button type="button" className="btn btn-sm btn-secondary" onClick={onClose} aria-label="Close">×</button>
      </header>

      <div className="chat-log" aria-live="polite">
        {messages.length === 0 && (
          <div style={{ display: 'grid', gap: 8, justifyItems: 'start' }}>
            <p style={{ margin: 0, fontSize: 13 }}>Ask about stock, samples, bookings, orders or tasks. Or say “order 2 ethanol”, “check out S-101 for 4 hours” or “remind me to book the confocal tomorrow”.</p>
            {STARTERS.map((s) => <button key={s} type="button" className="chat-starter" onClick={() => send(s)}>{s}</button>)}
          </div>
        )}
        {messages.map((m, i) => m.role === 'user' ? <div key={i} className="chat-me">{m.text}</div> : (
          <div key={i} className="chat-it">
            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><Answer reply={m} onOpen={(l) => openRecord(navigate, l.page, l.title)} /></div>
            {m.actions?.map((a) => (
              <div key={a.id} className="chat-action">
                <div>{a.summary}</div>
                {decided[a.id] ? (
                  <div role="status" style={{ color: 'var(--text-muted)' }}>{decided[a.id].text} {decided[a.id].page && <button type="button" className="chat-starter" onClick={() => navigate(decided[a.id].page!)}>Open</button>}</div>
                ) : (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => decide(a.id, true)}>Approve</button>
                    <button type="button" className="btn btn-sm btn-secondary" disabled={busy} onClick={() => decide(a.id, false)}>No thanks</button>
                  </div>
                )}
              </div>
            ))}
            {m.note && <div style={{ fontSize: 12, color: 'var(--warn-text)', marginTop: 6 }}>{m.note}</div>}
            {m.source && m.source !== 'LabOS' && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>Written by {m.source}. Check the linked records before you rely on it.</div>}
          </div>
        ))}
        {busy && <div className="chat-it" role="status" style={{ color: 'var(--text-muted)' }}>Looking through your records…</div>}
        <div ref={bottomRef} />
      </div>

      {status?.canChange && status.provider && (
        <div className="chat-foot-note">
          {status.outside ? `Answers are written by ${status.provider}.` : usesAi ? 'Answers are written by the AI on this computer.' : 'Answers come straight from your records, without AI.'}{' '}
          <button type="button" className="chat-link" onClick={() => allow(!status.outside)}>{status.outside ? 'Turn off' : `Use ${status.provider} for fuller answers`}</button>
        </div>
      )}
      <form className="chat-form" onSubmit={(e) => { e.preventDefault(); send(input); }}>
        <input ref={inputRef} className="form-input" value={input} maxLength={1000} onChange={(e) => setInput(e.target.value)} placeholder="Ask about your lab" aria-label="Your question" />
        <button className="btn btn-primary" disabled={!input.trim() || busy} aria-label="Send">↑</button>
      </form>
    </section>
  );
}
