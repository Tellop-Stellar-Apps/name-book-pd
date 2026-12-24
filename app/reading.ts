/**
 * One question to the network and its answer, as the page draws it.
 *
 *  - Nothing is asked on a timer. A question goes out when the page has one to
 *    ask (a published contract, a connected wallet), after a change, and when a
 *    person presses "Try again".
 *  - An answer that arrives after a newer question was asked is dropped.
 *  - While a question is asked again, the last good answer stays on the page.
 *
 * {@link openReading} is plain code with no React in it, so a check can run it;
 * {@link useReading} joins it to a page.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import type { StellarProblem } from '../lib/stellar/network.ts';

export type Refusal = { readonly ok: false; readonly reason: StellarProblem; readonly code?: number };
export type Answer<T> = ({ readonly ok: true } & T) | Refusal;

export type Reading<T> =
  /** There is nothing to ask: not published yet, or no wallet. */
  | { readonly kind: 'off' }
  | { readonly kind: 'reading' }
  /** The last good answer. `missed` says why a later question got none. */
  | { readonly kind: 'read'; readonly value: T; readonly missed: StellarProblem | null }
  | { readonly kind: 'problem'; readonly reason: StellarProblem };

export type OpenReading<T> = {
  readonly state: () => Reading<T>;
  /** What the state is about: the last `about` it was given. */
  readonly asked: () => string | null;
  readonly watch: (listener: () => void) => () => void;
  /** Asks `question` when `about` is new; `null` puts the reading off. The same `about` again asks nothing. */
  readonly about: (about: string | null, question: () => Promise<Answer<T>>) => void;
  /** Asks the last question once more; `fresh` hides the last answer while it does. Answers what was read, or `null`. */
  readonly again: (fresh?: boolean) => Promise<T | null>;
};

export function openReading<T extends object>(): OpenReading<T> {
  let state: Reading<T> = { kind: 'off' };
  let asked: string | null = null;
  let ask: (() => Promise<Answer<T>>) | null = null;
  let turn = 0;
  const listeners = new Set<() => void>();
  const show = (next: Reading<T>) => {
    state = next;
    for (const listener of [...listeners]) listener();
  };
  const again = async (fresh = false): Promise<T | null> => {
    if (ask === null) return null;
    turn += 1;
    const mine = turn;
    if (fresh || state.kind !== 'read') show({ kind: 'reading' });
    const answer = await ask();
    if (mine !== turn) return null;
    if (answer.ok) {
      show({ kind: 'read', value: answer, missed: null });
      return answer;
    }
    show(state.kind === 'read' ? { ...state, missed: answer.reason } : { kind: 'problem', reason: answer.reason });
    return null;
  };
  return {
    state: () => state,
    asked: () => asked,
    watch(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    about(about, question) {
      if (about === asked) return;
      asked = about;
      turn += 1;
      ask = about === null ? null : question;
      if (about === null) show({ kind: 'off' });
      else void again(true);
    },
    again,
  };
}

const OFF: Reading<never> = { kind: 'off' };

/**
 * Asks `question` once for each new `about` (a contract's address, a wallet's
 * address, or both joined), and nothing while `about` is `null`.
 */
export function useReading<T extends object>(about: string | null, question: () => Promise<Answer<T>>) {
  const [reading] = useState(() => openReading<T>());
  const latest = useRef(question);
  useEffect(() => {
    latest.current = question;
  });
  useEffect(() => {
    reading.about(about, () => latest.current());
  }, [reading, about]);
  const state = useSyncExternalStore(reading.watch, reading.state, () => OFF);
  const again = useCallback((fresh?: boolean) => reading.again(fresh), [reading]);
  // Until the effect above has asked, what is kept is another question's answer: it is never shown as this one's.
  if (reading.asked() !== about) return { state: about === null ? OFF : ({ kind: 'reading' } as const), again };
  return { state, again };
}
