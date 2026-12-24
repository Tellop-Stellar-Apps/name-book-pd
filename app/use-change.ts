'use client';

/**
 * A press that changes something, and how it ended: the button's wait, one
 * change at a time on the page, the line under the button, and the page read
 * again once when the change altered what it shows.
 *
 * A form that is emptied or closed once its change went through says so with
 * `after`, never by waiting for `start`: on a slow network the end is told
 * late, and a form that still holds the same amount would send it again.
 */

import { useEffect, useRef, useState } from 'react';

import type { ChangeEnd, OnStage } from '../lib/stellar/change.ts';

import { useWait } from './wallet-card.tsx';
import type { Outcome } from './wallet-card.tsx';

export type ChangeDesk = {
  /** Another change is under way, or one may still go through: every button for a change rests. */
  readonly busy: boolean;
  readonly onBusy: (busy: boolean) => void;
  /** Whether `HeldChangeLine` speaks of the change with this reference: it may still go through, or its end was told late. */
  readonly holds: (hash: string | null) => boolean;
  /** Whether the change with this reference was told late to have gone through. */
  readonly wentThrough: (hash: string | null) => boolean;
  /** Reads what the page shows once more. */
  readonly onChanged: () => Promise<unknown> | void;
};

/** Whether a change that ended this way may have altered what the page shows: it went through, or a contract or the network turned it down. */
export function changedThePage(end: ChangeEnd): boolean {
  return end.ok || end.reason === 'call-refused' || end.reason === 'rejected';
}

/**
 * `refusal` gives the app's own words for a contract's number, or `undefined`
 * for the kit's words for the reason.
 */
export function useChange(desk: ChangeDesk, refusal: (end: Extract<ChangeEnd, { readonly ok: false }>) => string | undefined) {
  const { wait, run } = useWait();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  /** What the form still does if its last change goes through, and that change's reference once it is known. */
  const last = useRef<{ hash: string | null; readonly after: () => void } | null>(null);
  const finish = () => {
    const after = last.current?.after;
    last.current = null;
    after?.();
  };
  useEffect(() => {
    if (last.current !== null && desk.wentThrough(last.current.hash)) finish();
  });

  /**
   * `done` says that it went through; as a function it is asked at the end, once the page was read again.
   * `after` runs once when this very change went through, now or told late, unless `clear` or another `start` came first.
   */
  const start = async (work: (onStage: OnStage) => Promise<ChangeEnd>, done: string | (() => string), after: () => void = () => {}): Promise<void> => {
    if (desk.busy) return;
    setOutcome(null);
    last.current = { hash: null, after };
    const end = await run(async (onStage) => {
      const ended = await work(onStage);
      if (changedThePage(ended)) await desk.onChanged();
      return ended;
    }, desk.onBusy);
    // Any other refusal may carry the reference of an earlier change, or of none that can still go through.
    if (last.current !== null) last.current.hash = end.ok || end.reason === 'still-pending' ? end.hash : null;
    if (end.ok || desk.wentThrough(end.hash)) finish();
    if (!end.ok && desk.holds(end.hash)) return;
    const words = end.ok ? undefined : refusal(end);
    setOutcome(
      end.ok
        ? { ok: true, hash: end.hash, words: typeof done === 'function' ? done() : done }
        : { ok: false, reason: end.reason, hash: end.hash, ...(words === undefined ? {} : { words }) },
    );
  };
  /** A form calls this when something in it is edited: the last end is told no longer, and `after` leaves the new words alone. */
  const clear = () => {
    last.current = null;
    setOutcome(null);
  };
  return { wait, outcome, start, clear };
}

/** One change of the page, as the part that starts it takes it. */
export type PageChange = ReturnType<typeof useChange>;
