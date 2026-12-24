'use client';

/** The book itself, set as a page of a telephone directory: at most twenty names at a time from the newest on, each page in the order of its letters. */

import { useState } from 'react';

import { Button } from '@/components/ui/button';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { readLatest } from '../lib/stellar/names.ts';
import type { NameEntry } from '../lib/stellar/names.ts';

import { useAskedAgain } from './name-desk.ts';
import type { NameDesk } from './name-desk.ts';
import { NoticeLine } from './notice-line.tsx';
import { useReading } from './reading.ts';
import { shortAddress } from './short-address.ts';
import { problemWords } from './stellar-problems.ts';

const LETTERS = [...'abcdefghijklmnopqrstuvwxyz'];

type PageProps = {
  readonly entries: readonly NameEntry[];
  /** The connected wallet, whose own name is marked. */
  readonly wallet: string | null;
  readonly resting?: boolean;
  /** A pressed name goes to the search line. */
  readonly onLook: (name: string) => void;
  readonly locale: Locale;
};

/** One page of names, and the red tabs over it. A tab goes to its letter; a letter with no name on this page is no link. */
export function BookPage({ entries, wallet, resting = false, onLook, locale }: PageProps) {
  const inOrder = [...entries].sort((one, other) => (one.name < other.name ? -1 : 1));
  const groups = LETTERS.map((letter) => ({ letter, names: inOrder.filter(({ name }) => name.startsWith(letter)) }));
  return (
    <div className="book-page">
      <nav aria-label={t('name.tabs', locale)} className="book-tabs">
        {groups.map(({ letter, names }) =>
          names.length > 0 ? (
            <a href={`#names-${letter}`} key={letter}>
              {letter}
            </a>
          ) : (
            <span aria-hidden="true" key={letter}>
              {letter}
            </span>
          ),
        )}
      </nav>
      {/* As a directory prints it: the first and the last name of the page, over its columns. */}
      <p aria-hidden="true" className="book-range">
        <span>{inOrder[0]?.name}</span>
        <span>{inOrder.at(-1)?.name}</span>
      </p>
      <div className="book-columns">
        {groups
          .filter(({ names }) => names.length > 0)
          .map(({ letter, names }) => (
            <section className="book-letter" key={letter}>
              <h3 id={`names-${letter}`}>{letter}</h3>
              <ul>
                {names.map((entry) => (
                  <BookLine entry={entry} key={entry.name} locale={locale} onLook={onLook} resting={resting} yours={entry.holder === wallet} />
                ))}
              </ul>
            </section>
          ))}
      </div>
    </div>
  );
}

function BookLine({ entry, yours, resting, onLook, locale }: { readonly entry: NameEntry; readonly yours: boolean; readonly resting: boolean; readonly onLook: (name: string) => void; readonly locale: Locale }) {
  return (
    <li data-state={entry.state} data-yours={yours}>
      <Button className="book-name" disabled={resting} onClick={() => onLook(entry.name)} variant="link">
        {entry.name}
      </Button>
      {yours ? <em>{t('name.markYours', locale)}</em> : null}
      <i aria-hidden="true" />
      {entry.state === 'running' ? <span title={entry.holder}>{shortAddress(entry.holder)}</span> : <span>{entry.state === 'ended' ? t('name.markEnded', locale) : t('name.markFree', locale)}</span>}
    </li>
  );
}

export function LatestNames({ contractId, desk, onLook, locale }: { readonly contractId: string; readonly desk: NameDesk; readonly onLook: (name: string) => void; readonly locale: Locale }) {
  /** Where the page starts; 0 is the newest name. */
  const [before, setBefore] = useState(0);
  const { state, again } = useReading(`${contractId} ${before}`, () => readLatest(contractId, before));
  useAskedAgain(desk.keepAsking, again);
  const page = state.kind === 'read' ? state.value : null;
  return (
    <section className="book-latest">
      <header>
        <h2>{before === 0 ? t('name.newestTitle', locale) : t('name.olderTitle', locale)}</h2>
        <div className="book-buttons">
          {before === 0 ? null : (
            <Button onClick={() => setBefore(0)} variant="outline">
              {t('name.newestAction', locale)}
            </Button>
          )}
          {page === null || page.nextBefore === 0 ? null : (
            <Button onClick={() => setBefore(page.nextBefore)} variant="outline">
              {t('name.olderAction', locale)}
            </Button>
          )}
        </div>
      </header>
      {state.kind === 'problem' ? (
        <div className="book-missed">
          <NoticeLine kind="refused">{problemWords(state.reason, locale)}</NoticeLine>
          <Button onClick={() => void again(true)} variant="outline">
            {t('wallet.tryAgain', locale)}
          </Button>
        </div>
      ) : null}
      {state.kind === 'reading' || state.kind === 'off' ? (
        <p className="book-blank" role="status">
          {t('name.turning', locale)}
        </p>
      ) : null}
      {page !== null && page.entries.length === 0 ? (
        <p className="book-blank">{page.nextBefore > 0 ? t('name.emptyPage', locale) : before === 0 ? t('name.emptyBook', locale) : t('name.lastPage', locale)}</p>
      ) : null}
      {page !== null && page.entries.length > 0 ? (
        <BookPage entries={page.entries} locale={locale} onLook={onLook} resting={desk.working} wallet={desk.wallet.kind === 'connected' ? desk.wallet.address : null} />
      ) : null}
    </section>
  );
}
