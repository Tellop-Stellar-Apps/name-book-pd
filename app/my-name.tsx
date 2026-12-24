'use client';

/** The connected wallet's own name: how long it is kept, renew it, hand it over, give it back, and a deposit that waits to be collected. */

import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { ChangeEnd, OnStage } from '../lib/stellar/change.ts';
import { DAYS_TO_RENEW, collectDeposit, giveBackName, handOverName, renewName } from '../lib/stellar/names.ts';
import type { BookOverview, NameEntry } from '../lib/stellar/names.ts';
import { isAccountAddress } from '../lib/stellar/network.ts';

import type { Mine, NameDesk } from './name-desk.ts';
import { amountWords, momentWords, refusalWords } from './name-words.ts';
import { NoticeLine } from './notice-line.tsx';
import { shortAddress } from './short-address.ts';
import { problemWords } from './stellar-problems.ts';
import { useChange } from './use-change.ts';
import { OutcomeLine, WaitButton } from './wallet-card.tsx';

const DAY = 86_400;

export function MyName({ contractId, desk, onLook, locale }: { readonly contractId: string; readonly desk: NameDesk; readonly onLook: (name: string) => void; readonly locale: Locale }) {
  const { wallet, mine } = desk;
  return (
    <section className="book-mine">
      <h2>{t('name.mineTitle', locale)}</h2>
      {/* The wallet card above says what stands in the way. */}
      {wallet.kind === 'connected' ? null : <p>{t('name.mineWaits', locale)}</p>}
      {wallet.kind === 'connected' && mine.kind === 'problem' ? (
        <div className="book-missed">
          <NoticeLine kind="refused">{problemWords(mine.reason, locale)}</NoticeLine>
          <Button onClick={() => void desk.mineAgain(true)} variant="outline">
            {t('wallet.tryAgain', locale)}
          </Button>
        </div>
      ) : null}
      {wallet.kind === 'connected' && (mine.kind === 'reading' || mine.kind === 'off') ? <p role="status">{t('name.looking', locale)}</p> : null}
      {wallet.kind === 'connected' && mine.kind === 'read' ? (
        <>
          {mine.missed === null ? null : <NoticeLine kind="flag">{problemWords(mine.missed, locale)}</NoticeLine>}
          <NameOf contractId={contractId} desk={desk} key={wallet.address} locale={locale} mine={mine.value} onLook={onLook} wallet={wallet.address} />
        </>
      ) : null}
    </section>
  );
}

type Job = 'renew' | 'hand-over' | 'give-back' | 'collect';

function NameOf({ contractId, wallet, mine, desk, onLook, locale }: { readonly contractId: string; readonly wallet: string; readonly mine: Mine; readonly desk: NameDesk; readonly onLook: (name: string) => void; readonly locale: Locale }) {
  const { entry, waiting } = mine;
  const { book } = desk;
  // Kept here and not beside a button: a change that goes through can take its own button away.
  const change = useChange(desk, (end) => refusalWords(end, false, locale));
  const [job, setJob] = useState<Job | null>(null);
  const [open, setOpen] = useState<'hand-over' | 'give-back' | null>(null);

  const start = (next: Job, work: (onStage: OnStage) => Promise<ChangeEnd>, done: string) => {
    setJob(next);
    // Only its own panel closes: an address written for handing over outlasts a renewal.
    void change.start(work, done, () => setOpen((now) => (now === next ? null : now)));
  };
  const waitOf = (one: Job) => (job === one ? change.wait : null);
  const toggle = (one: 'hand-over' | 'give-back') => {
    change.clear();
    setOpen(open === one ? null : one);
  };

  return (
    <>
      {entry === null ? (
        <p>{t('name.mineNone', locale)}</p>
      ) : (
        <div className="book-own" data-state={entry.state}>
          <h3>{entry.name}</h3>
          <OwnDays book={book} entry={entry} locale={locale} />
          <div className="book-buttons">
            {entry.state === 'free' ? (
              <Button className="book-main-button" disabled={desk.busy} onClick={() => onLook(entry.name)}>
                {t('name.takeAgain', locale)}
              </Button>
            ) : (
              <WaitButton
                busy={desk.busy}
                className="book-main-button"
                locale={locale}
                onClick={() => start('renew', (onStage) => renewName(contractId, wallet, onStage), t('name.renewed', locale))}
                wait={waitOf('renew')}
              >
                {t('name.renewAction', locale)}
              </WaitButton>
            )}
            {entry.state === 'running' ? (
              <Button aria-expanded={open === 'hand-over'} disabled={desk.busy} onClick={() => toggle('hand-over')} variant="outline">
                {t('name.handOver', locale)}
              </Button>
            ) : null}
            <Button aria-expanded={open === 'give-back'} disabled={desk.busy} onClick={() => toggle('give-back')} variant="outline">
              {t('name.giveBack', locale)}
            </Button>
          </div>
          {open === 'give-back' ? (
            <div className="book-panel">
              <p>{t('name.giveBackLine', locale)}</p>
              <WaitButton
                busy={desk.busy}
                locale={locale}
                onClick={() => start('give-back', (onStage) => giveBackName(contractId, wallet, onStage), t('name.givenBack', locale))}
                wait={waitOf('give-back')}
              >
                {t('name.giveBackAction', locale)}
              </WaitButton>
            </div>
          ) : null}
          {open === 'hand-over' && entry.state === 'running' ? (
            <HandOver
              desk={desk}
              locale={locale}
              onHandOver={(to) => start('hand-over', (onStage) => handOverName(contractId, wallet, to, onStage), t('name.handedOver', locale, { wallet: shortAddress(to) }))}
              wait={waitOf('hand-over')}
              wallet={wallet}
            />
          ) : null}
          {/* The book does not say who took a name first, so this stands under every name. */}
          <p className="st-quiet">{t('name.handedToYou', locale)}</p>
        </div>
      )}
      {waiting > BigInt(0) ? (
        <div className="book-panel" data-waiting="">
          <p>{t('name.waitingLine', locale, { amount: amountWords(waiting, locale) })}</p>
          <WaitButton
            busy={desk.busy}
            locale={locale}
            onClick={() => start('collect', (onStage) => collectDeposit(contractId, wallet, onStage), t('name.collected', locale))}
            wait={waitOf('collect')}
          >
            {t('name.collectAction', locale)}
          </WaitButton>
        </div>
      ) : null}
      <OutcomeLine locale={locale} outcome={change.outcome} />
    </>
  );
}

function HandOver(props: { readonly desk: NameDesk; readonly wallet: string; readonly wait: ReturnType<typeof useChange>['wait']; readonly onHandOver: (to: string) => void; readonly locale: Locale }) {
  const { desk, locale } = props;
  const [typed, setTyped] = useState('');
  const to = typed.trim();
  const wrong = to === '' ? null : !isAccountAddress(to) ? problemWords('invalid-address', locale) : to === props.wallet ? t('name.ownWallet', locale) : null;
  const ready = to !== '' && wrong === null;
  return (
    <form
      className="book-panel book-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !desk.busy) props.onHandOver(to);
      }}
    >
      <p>{t('name.handOverLine', locale)}</p>
      <label htmlFor="book-hand-over">{t('name.handOverTo', locale)}</label>
      <Input
        aria-describedby={wrong === null ? undefined : 'book-hand-over-wrong'}
        aria-invalid={wrong !== null}
        autoComplete="off"
        disabled={desk.working}
        id="book-hand-over"
        maxLength={80}
        onChange={(event: { target: { value: string } }) => setTyped(event.target.value)}
        placeholder={t('wallet.sendToHint', locale)}
        spellCheck={false}
        type="text"
        value={typed}
      />
      {wrong === null ? null : (
        <p className="book-wrong" id="book-hand-over-wrong">
          {wrong}
        </p>
      )}
      <WaitButton busy={desk.busy || !ready} locale={locale} type="submit" wait={props.wait}>
        {t('name.handOverAction', locale)}
      </WaitButton>
    </form>
  );
}

/** Where the name stands in its days: one mark for each day it is kept, then one for each day only its holder can renew it. */
function OwnDays({ entry, book, locale }: { readonly entry: NameEntry; readonly book: BookOverview | null; readonly locale: Locale }) {
  const days = book === null ? 0 : book.daysKept;
  // The clock may have been read before a renewal: the name never has more days than the book gives.
  const gone = book === null ? 0 : Math.max(0, days - Math.ceil((entry.endsAt - book.now) / DAY));
  return (
    <>
      {entry.state === 'running' ? <p>{t('name.until', locale, { moment: momentWords(entry.endsAt, locale) })}</p> : null}
      {entry.state === 'ended' ? <p>{t('name.ownEnded', locale, { moment: momentWords(entry.freeAt, locale) })}</p> : null}
      {entry.state === 'free' ? <p>{t('name.ownFree', locale)}</p> : null}
      {book === null || entry.state === 'free' ? null : (
        <div className="book-days">
          <div aria-hidden="true" className="book-days-marks">
            {Array.from({ length: days + DAYS_TO_RENEW }, (_, day) => (
              <i data-day={day < gone ? 'gone' : day < days ? 'kept' : 'last'} key={day} />
            ))}
          </div>
          <p>
            {entry.state === 'running'
              ? t('name.daysLeft', locale, { days: String(Math.max(1, days - gone)), more: String(DAYS_TO_RENEW) })
              : t('name.daysToRenew', locale, { days: String(Math.max(1, Math.ceil((entry.freeAt - book.now) / DAY))) })}
          </p>
        </div>
      )}
    </>
  );
}
