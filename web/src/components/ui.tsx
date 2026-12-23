import type { ComponentChildren } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import type { InkId } from '../../../shared/inks.ts';
import type { LevelInfo, Rewards } from '../../../shared/schemas.ts';
import { INKS } from '../../../shared/inks.ts';
import { num } from '../format.ts';
import { takeArrival } from '../router.ts';

const BOTTLE = 'M42 14h36v18c0 6 26 12 26 34v28c0 8-6 14-14 14H30c-8 0-14-6-14-14V66c0-22 26-28 26-34z';

/** An ink bottle that fills up. `fill` runs from 0 to 1. */
export function Bottle({ fill, label }: { fill: number; label: string }) {
  const id = useId();
  const level = Math.min(1, Math.max(0, fill));
  // The liquid's surface moves between the bottom of the glass and its shoulders.
  const y = 104 - level * 62;
  return (
    <svg class="bottle" viewBox="8 0 104 116" role="img" aria-label={label}>
      <defs><clipPath id={id}><path d={BOTTLE} /></clipPath></defs>
      <path d={BOTTLE} class="glass" />
      <g clip-path={`url(#${id})`}>
        {level > 0 && (
          <g class="liquid" style={{ transform: `translateY(${y}px)` }}>
            <path d="M-60 4q15-7 30 0t30 0 30 0 30 0 30 0 30 0 30 0 30 0V120H-60z" />
          </g>
        )}
        <path d="M27 70c0-9 5-14 11-18" class="shine" />
      </g>
      <path d={BOTTLE} class="rim" />
      <rect x="37" y="5" width="46" height="13" rx="4.5" class={level >= 1 ? 'cap full' : 'cap'} />
    </svg>
  );
}

/** A member's small bottle in their own ink. */
export function Avatar({ ink, level }: { ink: InkId; level?: number }) {
  return (
    <span class="avatar" data-ink={ink}>
      <svg viewBox="8 0 104 116" aria-hidden="true"><path d={BOTTLE} /><rect x="37" y="5" width="46" height="13" rx="4.5" /></svg>
      {level !== undefined && <span class="avatar-level" title={`Level ${level}`}>{level}</span>}
    </span>
  );
}

export function LevelBar({ level }: { level: LevelInfo }) {
  return (
    <div class="level">
      <div class="level-text">
        <strong>Level {level.level}</strong> <span>{level.title}</span>
        <span class="level-xp">{num(level.span - level.into)} XP to level {level.level + 1}</span>
      </div>
      <Meter value={level.into} max={level.span} label={`${level.into} of ${level.span} XP`} kind="xp" />
    </div>
  );
}

export function Meter({ value, max, label, kind = '' }: { value: number; max: number; label: string; kind?: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div class={`meter ${kind}`} role="progressbar" aria-label={label} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <div style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Moves the keyboard and screen readers to the top of the page's own content. */
export const focusHeading = () => document.querySelector<HTMLElement>('#main h1')?.focus({ preventScroll: true });

export function Page({ title, action, children }: { title: string; action?: ComponentChildren; children: ComponentChildren }) {
  useEffect(() => { document.title = `${title} · Inkwell`; }, [title]);
  useEffect(() => { if (takeArrival()) focusHeading(); }, []);
  return (
    <main id="main">
      <header class="page-head"><h1 tabIndex={-1}>{title}</h1>{action}</header>
      {children}
    </main>
  );
}

export function Loading({ error, retry }: { error?: string | undefined; retry?: () => void }) {
  if (!error) return <main aria-busy="true"><p class="muted">Loading…</p></main>;
  return <main><p role="alert">{error}</p>{retry && <button onClick={retry}>Try again</button>}</main>;
}

export function Empty({ title, children }: { title: string; children: ComponentChildren }) {
  return <div class="empty"><h3>{title}</h3><p>{children}</p></div>;
}

/** Several related sections of a page under one heading. */
export function Group({ title, children }: { title: string; children: ComponentChildren }) {
  return <section class="group"><h2>{title}</h2><div class="group-body">{children}</div></section>;
}

/** A small menu for things that aren't needed often enough to show on every row. */
export function Menu({ label, items }: { label: string; items: { name: string; onSelect: () => void }[] }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => { ref.current!.open = false; };
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!ref.current!.contains(e.target as Node)) close(); };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { close(); ref.current!.querySelector('summary')!.focus(); } };
    addEventListener('pointerdown', away);
    addEventListener('focusin', away);
    addEventListener('keydown', escape);
    return () => { removeEventListener('pointerdown', away); removeEventListener('focusin', away); removeEventListener('keydown', escape); };
  }, [open]);
  return (
    <details class="menu" ref={ref} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary aria-label={label} title={label}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg></summary>
      <div class="menu-items">{items.map((i) => <button key={i.name} type="button" onClick={() => { close(); i.onSelect(); }}>{i.name}</button>)}</div>
    </details>
  );
}

/** What someone is typing. It follows the saved text when that changes, unless they've already changed it here. */
export function useDraft(saved: string) {
  const [draft, setDraft] = useState(saved);
  const last = useRef(saved);
  useEffect(() => {
    const before = last.current;
    last.current = saved;
    setDraft((d) => (d === before ? saved : d));
  }, [saved]);
  return [draft, setDraft] as const;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ComponentChildren }) {
  return <label class="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

export function Choice<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset class="choice">
      <legend class="sr">{label}</legend>
      {options.map((o) => (
        <label key={o.value}>
          <input type="radio" name={name} checked={o.value === value} onChange={() => onChange(o.value)} />
          <span>{o.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** A form that sends itself, shows what went wrong, and can't be sent twice. */
export function Form({ onSubmit, submit, children, secondary, class: className = '' }: {
  onSubmit: () => Promise<unknown>; submit: string; children: ComponentChildren; secondary?: ComponentChildren; class?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const send = async (e: SubmitEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onSubmit();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={send} class={className}>
      {children}
      {error && <p class="error" role="alert">{error}</p>}
      <div class="actions"><button class="primary" disabled={busy}>{submit}</button>{secondary}</div>
    </form>
  );
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => { ref.current!.showModal(); }, []);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onClose={onClose}
      onMouseDown={(e) => { if (e.target === ref.current) ref.current!.close(); }}>
      <div class="dialog-body">
        <header><h2 id={titleId}>{title}</h2><button class="quiet" onClick={() => ref.current!.close()}>Close</button></header>
        {children}
      </div>
    </dialog>
  );
}

export function Seal({ mark, earned, ink }: { mark: string; earned: boolean; ink?: InkId }) {
  return (
    <span class={`seal ${earned ? 'earned' : ''}`} data-ink={ink} aria-hidden="true">
      <svg viewBox="0 0 100 100">
        <path d="M50 3c9 0 10 6 18 8s14-1 20 6 1 13 4 21 9 10 6 19-9 9-12 16-1 15-9 20-14 0-21 2-9 6-17 4-9-7-17-10-15 0-20-7 0-13-2-21-7-11-4-19 9-9 12-16 1-14 9-19 13 0 20-2S41 3 50 3z" />
        <circle cx="49" cy="50" r="33" />
      </svg>
      <b class={mark.length > 3 ? 'long' : ''}>{mark}</b>
    </span>
  );
}

export const nothingWon = (r: Rewards) => !r.levelUp && r.badges.length === 0;

export function Celebration({ rewards, onClose }: { rewards: Rewards; onClose: () => void }) {
  const { levelUp, badges, newInks, xp } = rewards;
  return (
    <Dialog title={levelUp ? `Level ${levelUp.level}!` : badges.length > 1 ? 'New seals!' : 'New seal!'} onClose={onClose}>
      <div class="celebration">
        {levelUp && <p class="big">You’re now a <mark>{levelUp.title}</mark></p>}
        {badges.length > 0 && (
          <ul class="won">{badges.map((b) => (
            <li key={b.id}><Seal mark={b.mark} earned /><div><strong>{b.name}</strong><br />{b.description}</div></li>
          ))}</ul>
        )}
        {newInks.map((id) => (
          <p key={id} class="new-ink"><Avatar ink={id} /> {INKS.find((i) => i.id === id)!.name} ink unlocked. Switch to it in Settings.</p>
        ))}
        {xp > 0 && <p class="muted">+{num(xp)} XP</p>}
      </div>
    </Dialog>
  );
}
