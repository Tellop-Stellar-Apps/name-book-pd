'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { Button } from '@/components/ui/button';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { insideTellopPreview } from '../lib/stellar/freighter.ts';
import { checkHeld, heldEnded, heldText, isHeld, readHeld, watchHeld } from '../lib/stellar/held-change.ts';
import type { HeldEnded } from '../lib/stellar/held-change.ts';
import { explorerAccountUrl, explorerTxUrl } from '../lib/stellar/network.ts';

import { problemWords } from './stellar-problems.ts';

/**
 * The connected wallet's change that may still go through
 * (`lib/stellar/held-change.ts`), as the page shows it: while there is one, the
 * wallet's other changes rest, and "Check again" asks the network how it ended.
 * Nothing is asked on a timer.
 */
export type HeldChangeView = {
  /** The reference of the change that may still go through, or `null` when there is none. */
  readonly hash: string | null;
  readonly checking: boolean;
  /** How the last one ended, checked on here or told by another tab, until the wallet's next change. */
  readonly ended: (HeldEnded & { readonly wallet: string }) | null;
  readonly check: () => void;
  /** Whether the line here speaks of the change `hash`, so that a button's own line need not. */
  readonly holds: (hash: string | null) => boolean;
  /** Whether the change `hash` was told late to have gone through: what its form still has to do is done then (`use-change.ts`). */
  readonly wentThrough: (hash: string | null) => boolean;
};

/** `onEnded` runs once a held change has ended, here or in another tab: what the page shows may be old. */
export function useHeldChange(wallet: string | null, onEnded: () => void): HeldChangeView {
  const [checking, setChecking] = useState(false);
  const tell = useRef(onEnded);
  useEffect(() => {
    tell.current = onEnded;
  });

  const watch = useCallback((listener: () => void) => watchHeld(listener, () => tell.current()), []);
  const text = useSyncExternalStore(watch, () => (wallet === null ? null : heldText(wallet)), () => null);
  const told = useSyncExternalStore(watchHeld, () => (wallet === null ? null : heldEnded(wallet)), () => null);
  const hash = readHeld(text)?.hash ?? null;
  const ended: HeldEnded | null = hash !== null ? null : text !== null ? { hash: null, end: 'unreadable' } : told;

  const check = async () => {
    if (wallet === null || hash === null || checking) return;
    setChecking(true);
    const end = await checkHeld(wallet);
    setChecking(false);
    if (end !== null && end !== 'waiting') tell.current();
  };

  return {
    hash,
    checking,
    ended: wallet === null || ended === null ? null : { wallet, ...ended },
    check: () => void check(),
    holds: (asked) => wallet !== null && asked !== null && (isHeld(wallet, asked) || heldEnded(wallet)?.hash === asked),
    wentThrough: (asked) => wallet !== null && asked !== null && heldEnded(wallet)?.hash === asked && heldEnded(wallet)?.end === 'went-through',
  };
}

/** The line about a change that may still go through, with "Check again", and then how it ended. */
export function HeldChangeLine(props: { readonly held: HeldChangeView; readonly busy: boolean; readonly locale: Locale }) {
  const { held, locale } = props;
  // While a button works, its own words say where the change is.
  if (props.busy || (held.hash === null && held.ended === null)) return null;
  const lost = held.hash === null ? held.ended : null;
  if (lost?.end === 'unreadable') {
    const wallet = insideTellopPreview() ? null : explorerAccountUrl(lost.wallet);
    return (
      <div className="flex flex-col items-start gap-2 text-sm" data-held-change="unreadable">
        <p className="m-0" role="status">
          {t('wallet.heldUnreadable', locale)}
        </p>
        {wallet === null ? null : (
          <a className="underline underline-offset-4" href={wallet} rel="noopener noreferrer" target="_blank">
            {t('wallet.seeWalletOnExplorer', locale)}
          </a>
        )}
      </div>
    );
  }
  const hash = held.hash ?? held.ended?.hash ?? null;
  const wentThrough = held.hash === null && held.ended?.end === 'went-through';
  const reason = held.hash !== null || lost === null || lost.end === 'went-through' ? 'still-pending' : lost.end;
  // One that can no longer go through never reached the network: there is nothing to see there.
  const link = hash === null || reason === 'expired' || insideTellopPreview() ? null : explorerTxUrl(hash);
  return (
    <div className="flex flex-col items-start gap-2 text-sm" data-held-change={held.hash === null ? held.ended?.end : 'waiting'}>
      <p className="m-0" role="status">
        {wentThrough ? t('wallet.confirmed', locale) : problemWords(reason, locale)}
      </p>
      {link === null ? null : (
        <a className="underline underline-offset-4" href={link} rel="noopener noreferrer" target="_blank">
          {t('wallet.seeOnExplorer', locale)}
        </a>
      )}
      {held.hash === null ? null : (
        <Button disabled={held.checking} onClick={held.check} variant="outline">
          {t('wallet.checkAgain', locale)}
        </Button>
      )}
    </div>
  );
}
