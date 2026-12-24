/**
 * A change the person approved and the network has not told the end of yet.
 *
 * A slow network may carry out a change long after the page stopped waiting for
 * it. Sending the same thing again would then do it twice, so a wallet's change
 * is held from the moment before it is sent until the network says how it ended:
 *
 *  - {@link sendHeld} gets a change approved and sends it, one at a time for
 *    each wallet, in every tab of this browser. While one is held it sends
 *    nothing and answers `another-change`.
 *  - {@link checkHeld} asks the network once how the held change ended. It
 *    never sends anything.
 *  - {@link heldEnded} says how it ended, in every tab: the tab that lets go of
 *    a change writes its end into the note before it takes the note away, and
 *    the browser hands every other tab the note's last words.
 *
 * Only the change's public reference and the last second it is valid for are
 * kept, in this browser, so they outlast a reload. Never the signed change, the
 * amount or another wallet. Where the browser keeps nothing for this page, they
 * are kept until the page is closed.
 */

import { connect } from './fundraiser.ts';
import { isRecord } from './http.ts';
import { isTransactionHash, readSignedTransaction } from './network.ts';
import type { Endpoints, StellarProblem } from './network.ts';

const KEPT_AS = 'name-book.testnet.held.v1.';

/** How long the library makes a change valid for (`CALL_VALID_SECONDS` in `fundraiser.ts`). */
const VALID_SECONDS = 300;

export type HeldChange = { readonly hash: string; readonly lastMoment: number };

export type Refused = { readonly ok: false; readonly reason: StellarProblem; readonly hash: string | null };

type Answer = { readonly ok: true; readonly hash: string } | Refused;

type Approved = { readonly ok: true; readonly signedXdr: string };

const notKept = new Map<string, string>();
const listeners = new Set<() => void>();

/** How a held change ended, or `waiting` while it may still go through. */
export type HeldEnd = 'went-through' | 'rejected' | 'expired' | 'record-gone' | 'waiting';

/** How a wallet's last held change ended. `hash` is `null` when this browser could not read its note. */
export type HeldEnded = { readonly hash: string | null; readonly end: Exclude<HeldEnd, 'waiting'> | 'unreadable' };

const UNREADABLE: HeldEnded = Object.freeze({ hash: null, end: 'unreadable' });
const ENDS: ReadonlySet<unknown> = new Set(['went-through', 'rejected', 'expired']);

/** What each open tab was told, by wallet. A test opens several tabs in one program. */
const told = new WeakMap<object, Map<string, HeldEnded>>();

function toldIn(here: object): Map<string, HeldEnded> {
  const ends = told.get(here) ?? new Map<string, HeldEnded>();
  told.set(here, ends);
  return ends;
}

const nameFor = (wallet: string) => KEPT_AS + wallet;

/** What is kept for `wallet`, as it was written: the same text while nothing changed. */
export function heldText(wallet: string): string | null {
  const name = nameFor(wallet);
  try {
    return notKept.get(name) ?? window.localStorage.getItem(name);
  } catch {
    return notKept.get(name) ?? null;
  }
}

export function readHeld(text: string | null): HeldChange | null {
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    if (!isRecord(value) || !isTransactionHash(value.hash) || !Number.isSafeInteger(value.lastMoment)) return null;
    return { hash: value.hash, lastMoment: Number(value.lastMoment) };
  } catch {
    return null;
  }
}

export function forgetUnreadable(wallet: string): boolean {
  const text = heldText(wallet);
  if (text === null || readHeld(text) !== null) return false;
  try {
    window.localStorage.removeItem(nameFor(wallet));
  } catch {
    return false;
  }
  toldIn(window).set(wallet, UNREADABLE);
  for (const listener of [...listeners]) listener();
  return heldText(wallet) === null;
}

/**
 * How `wallet`'s last held change ended, until its next one: told late, by
 * {@link checkHeld} here or by the tab where it ended. A change that ends while
 * its own button still waits is told by that button alone.
 */
export function heldEnded(wallet: string): HeldEnded | null {
  return typeof window === 'undefined' ? null : (toldIn(window).get(wallet) ?? null);
}

/** Whether `hash` is the change `wallet` is held for right now. */
export function isHeld(wallet: string, hash: string | null): boolean {
  return hash !== null && readHeld(heldText(wallet))?.hash === hash;
}

function keep(wallet: string, change: HeldChange): void {
  const name = nameFor(wallet);
  const text = JSON.stringify(change);
  toldIn(window).delete(wallet);
  try {
    window.localStorage.setItem(name, text);
    notKept.delete(name);
  } catch {
    notKept.set(name, text);
  }
  for (const listener of [...listeners]) listener();
}

/** Lets go of `held`, and of nothing a later change has put in its place. */
function letGo(wallet: string, held: HeldChange, end: HeldEnded['end']): void {
  if (!isHeld(wallet, held.hash)) return;
  const name = nameFor(wallet);
  notKept.delete(name);
  try {
    window.localStorage.setItem(name, JSON.stringify({ ...held, end }));
  } catch {
    // The other tabs then say that they do not know how it ended.
  }
  try {
    window.localStorage.removeItem(name);
  } catch {
    // Nothing was kept there.
  }
  for (const listener of [...listeners]) listener();
}

/** How the change of a note that is gone ended, from the note's last words. */
function lastWords(text: string | null): HeldEnded {
  const held = readHeld(text);
  if (text === null || held === null) return UNREADABLE;
  const { end } = JSON.parse(text) as { readonly end?: HeldEnded['end'] };
  return { hash: held.hash, end: end !== undefined && ENDS.has(end) ? end : 'record-gone' };
}

/** Calls `listener` whenever a change is held or let go, in this tab or another; `onEnded` when another tab let one go. */
export function watchHeld(listener: () => void, onEnded: () => void = () => {}): () => void {
  const here = window;
  const elsewhere = (event: StorageEvent) => {
    // An event without a name: the whole store was emptied at once.
    if (event.key !== null && !event.key.startsWith(KEPT_AS)) return;
    const ended = event.key !== null && event.newValue === null ? lastWords(event.oldValue) : null;
    if (event.key !== null) {
      const wallet = event.key.slice(KEPT_AS.length);
      if (ended === null) toldIn(here).delete(wallet);
      else toldIn(here).set(wallet, ended);
    }
    listener();
    if (event.newValue === null && ended !== UNREADABLE) onEnded();
  };
  listeners.add(listener);
  window.addEventListener('storage', elsewhere);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', elsewhere);
  };
}

/** Runs `work` unless a change of this wallet is under way in another tab. */
async function alone<T>(wallet: string, work: () => Promise<T>, otherwise: T): Promise<T> {
  const locks = window.navigator?.locks;
  if (locks === undefined) return work();
  return locks.request(nameFor(wallet), { ifAvailable: true }, (lock) => (lock === null ? Promise.resolve(otherwise) : work()));
}

/**
 * Gets a change approved (`approve`: prepared, then signed in the wallet) and
 * sends it, unless an earlier one of this wallet may still go through. It is
 * held before it is sent, so a page that closes in between does not forget it.
 *
 * `unsure` names the answers that do not say it was refused. A busy contract
 * service answers the same whether or not it passed the change on, so that is
 * one of them.
 */
export async function sendHeld<Sent extends Answer>(
  wallet: string,
  approve: () => Promise<Approved | Sent | Refused>,
  send: (signedXdr: string) => Promise<Sent>,
  unsure: readonly StellarProblem[] = ['still-pending', 'busy'],
): Promise<Sent | Refused> {
  if (typeof window === 'undefined') {
    // No page is open here, so there is no button to press again.
    const approved = await approve();
    return 'signedXdr' in approved ? send(approved.signedXdr) : approved;
  }
  return alone<Sent | Refused>(
    wallet,
    async () => {
      const text = heldText(wallet);
      const earlier = readHeld(text);
      if (earlier !== null) return { ok: false, reason: 'another-change', hash: earlier.hash };
      if (text !== null) {
        forgetUnreadable(wallet);
        return { ok: false, reason: 'record-gone', hash: null };
      }
      const approved = await approve();
      if (!('signedXdr' in approved)) return approved;
      const signed = readSignedTransaction(approved.signedXdr);
      if (!signed.ok) return { ok: false, reason: signed.reason, hash: null };
      const { hash } = signed;
      const waiting: Refused = { ok: false, reason: 'still-pending', hash };
      const held: HeldChange = { hash, lastMoment: Number(signed.transaction.timeBounds?.maxTime ?? '0') };
      keep(wallet, held);
      let sent: Sent;
      try {
        sent = await send(approved.signedXdr);
      } catch {
        return waiting;
      }
      if (!sent.ok && unsure.includes(sent.reason)) return waiting;
      // Its own button tells how it ended, also when another tab was told first.
      toldIn(window).delete(wallet);
      letGo(wallet, held, sent.ok ? 'went-through' : 'rejected');
      return sent;
    },
    { ok: false, reason: 'another-change', hash: null },
  );
}

/**
 * The network's word on a change. Only an answer about this very change counts.
 * Once the network's own clock is past the last second the change was valid
 * for, it can no longer go through; whether it did before that is known only
 * while the network's record reaches back that far (`record-gone` when not).
 */
async function endOf({ hash, lastMoment }: HeldChange, endpoints?: Endpoints): Promise<HeldEnd> {
  let found: unknown;
  try {
    found = await connect(endpoints).server._getTransaction(hash);
  } catch {
    return 'waiting';
  }
  if (!isRecord(found) || (found.txHash !== undefined && found.txHash !== hash)) return 'waiting';
  if (found.status === 'SUCCESS') return 'went-through';
  if (found.status === 'FAILED') return 'rejected';
  const now = Number(found.latestLedgerCloseTime);
  if (found.status !== 'NOT_FOUND' || lastMoment <= 0 || !Number.isSafeInteger(now) || now <= lastMoment) return 'waiting';
  const oldest = Number(found.oldestLedgerCloseTime);
  return Number.isSafeInteger(oldest) && oldest > 0 && oldest <= lastMoment - VALID_SECONDS ? 'expired' : 'record-gone';
}

/** Asks the network once how `wallet`'s held change ended, and lets go of it once it has. */
export async function checkHeld(wallet: string, endpoints?: Endpoints): Promise<HeldEnd | null> {
  const text = heldText(wallet);
  const held = readHeld(text);
  if (held === null) return text !== null && (await alone(wallet, async () => forgetUnreadable(wallet), false)) ? 'record-gone' : null;
  const end = await endOf(held, endpoints);
  if (end !== 'waiting' && isHeld(wallet, held.hash)) {
    toldIn(window).set(wallet, { hash: held.hash, end });
    letGo(wallet, held, end);
  }
  return end;
}
