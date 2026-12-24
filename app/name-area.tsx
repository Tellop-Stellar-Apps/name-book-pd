'use client';

/**
 * The working part of the page once the contract is published: the search line
 * and its answer, the book, the wallet and the wallet's own name.
 *
 * It keeps what they share: the book's values, the wallet, one change at a
 * time, and the list of questions to ask again after a change.
 */

import { useCallback, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';

import { formatDecimal } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { isName, readMine, readOverview } from '../lib/stellar/names.ts';

import { LatestNames } from './book-page.tsx';
import { CopyLine } from './copy-line.tsx';
import { HeldChangeLine, useHeldChange } from './held-change.tsx';
import { MyName } from './my-name.tsx';
import { useAskedAgain } from './name-desk.ts';
import type { Again, NameDesk } from './name-desk.ts';
import { NameResult } from './name-result.tsx';
import { NotAName, SearchLine, useSearch } from './name-search.tsx';
import { amountWords } from './name-words.ts';
import { NoticeLine } from './notice-line.tsx';
import { useReading } from './reading.ts';
import { problemWords } from './stellar-problems.ts';
import { WalletCard } from './wallet-card.tsx';
import type { WalletSeen } from './wallet-seen.ts';

export function NameArea({ contractId, locale }: { readonly contractId: string; readonly locale: Locale }) {
  const [wallet, setWallet] = useState<WalletSeen>({ kind: 'checking' });
  const [working, setWorking] = useState(false);
  const [changes, setChanges] = useState(0);
  const questions = useRef(new Set<Again>());
  const search = useSearch();

  const keepAsking = useCallback((again: Again) => {
    questions.current.add(again);
    return () => {
      questions.current.delete(again);
    };
  }, []);
  const onChanged = useCallback(async () => {
    setChanges((count) => count + 1);
    await Promise.all([...questions.current].map((again) => again()));
  }, []);

  const address = wallet.kind === 'connected' ? wallet.address : null;
  const overview = useReading(contractId, () => readOverview(contractId));
  const mine = useReading(address === null ? null : `${contractId} ${address}`, () => readMine(contractId, address ?? ''));
  useAskedAgain(keepAsking, overview.again);
  useAskedAgain(keepAsking, mine.again);

  const held = useHeldChange(address, () => void onChanged());
  const book = overview.state.kind === 'read' ? overview.state.value.overview : null;
  const desk: NameDesk = {
    wallet,
    working,
    busy: working || held.hash !== null,
    onBusy: setWorking,
    holds: held.holds,
    wentThrough: held.wentThrough,
    onChanged,
    keepAsking,
    book,
    mine: mine.state,
    mineAgain: mine.again,
  };
  const missed = overview.state.kind === 'problem' ? overview.state.reason : overview.state.kind === 'read' ? overview.state.missed : null;
  const gone = missed === 'contract-not-found';

  return (
    <>
      {missed === null ? null : (
        <div className="book-missed">
          <NoticeLine kind="flag">{gone ? t('name.gone', locale) : problemWords(missed, locale)}</NoticeLine>
          {/* What stops one question stops them all: this asks every part again. */}
          <Button onClick={() => void onChanged()} variant="outline">
            {t('wallet.tryAgain', locale)}
          </Button>
        </div>
      )}
      {/* With no contract there is no book to ask: only the wallet stays. */}
      {gone ? null : (
        <div className="book-ask">
          <SearchLine locale={locale} resting={working} search={search} />
          <div aria-live="polite">
            {search.asked === null ? (
              <p className="book-counts">
                {t('name.restHint', locale)} {book === null ? null : t('name.restCounts', locale, { count: formatDecimal(String(book.names), locale), amount: amountWords(book.deposit, locale) })}
              </p>
            ) : isName(search.asked) ? (
              <NameResult contractId={contractId} desk={desk} key={search.turn} locale={locale} name={search.asked} />
            ) : (
              <NotAName asked={search.asked} locale={locale} onLook={search.look} resting={working} />
            )}
          </div>
        </div>
      )}
      <div className="book-open">
        <aside className="book-side">
          <WalletCard locale={locale} onWallet={setWallet} readAgain={changes} />
          <HeldChangeLine busy={working} held={held} locale={locale} />
          {gone ? null : <MyName contractId={contractId} desk={desk} locale={locale} onLook={search.look} />}
        </aside>
        {gone ? null : (
          <div className="book-paper">
            <LatestNames contractId={contractId} desk={desk} locale={locale} onLook={search.look} />
            <CopyLine label={t('name.bookAddress', locale)} locale={locale} value={contractId} />
          </div>
        )}
      </div>
    </>
  );
}
