/** What the parts of the page share: the book's own values, the wallet and its name, one change at a time, and the questions to ask again after a change. */

import { useEffect } from 'react';

import type { BookOverview, NameEntry } from '../lib/stellar/names.ts';

import type { Reading } from './reading.ts';
import type { ChangeDesk } from './use-change.ts';
import type { WalletSeen } from './wallet-seen.ts';

export type Again = (fresh?: boolean) => Promise<unknown>;

/** What the book holds for the connected wallet: its name, also after its end, and the deposits that wait for it. */
export type Mine = { readonly entry: NameEntry | null; readonly waiting: bigint };

export type NameDesk = ChangeDesk & {
  readonly wallet: WalletSeen;
  /** A change is under way right now: what is on the page stays until it ends. */
  readonly working: boolean;
  /** The deposit, the days and the network's clock, or `null` until they were read. */
  readonly book: BookOverview | null;
  readonly mine: Reading<Mine>;
  readonly mineAgain: Again;
  /** Keeps a question to ask again after each change; answers how to forget it. */
  readonly keepAsking: (again: Again) => () => void;
};

/** Asks `again` after each change on the page, for as long as this part is drawn. */
export function useAskedAgain(keepAsking: NameDesk['keepAsking'], again: Again): void {
  useEffect(() => keepAsking(again), [keepAsking, again]);
}
