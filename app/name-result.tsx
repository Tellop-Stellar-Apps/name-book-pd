'use client';

/** What the book says about one name, and what a person can do with it: take it while it is free, or send test XLM to the wallet that holds it. */

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { claimName, readEntry, sendToName } from '../lib/stellar/names.ts';
import type { NameEntry } from '../lib/stellar/names.ts';
import { isContractAddress } from '../lib/stellar/network.ts';

import { amountProblemWords, readAmount } from './amount-text.ts';
import { CopyLine } from './copy-line.tsx';
import { useAskedAgain } from './name-desk.ts';
import type { NameDesk } from './name-desk.ts';
import { amountWords, momentWords, refusalWords } from './name-words.ts';
import { NoticeLine } from './notice-line.tsx';
import { useReading } from './reading.ts';
import { shortAddress } from './short-address.ts';
import { problemWords } from './stellar-problems.ts';
import { useChange } from './use-change.ts';
import { OutcomeLine, WaitButton } from './wallet-card.tsx';
import { walletFirst } from './wallet-first.ts';
import type { ChangeWait } from './wallet-wait.ts';

/** The network keeps about this much in every wallet: 1 test XLM. */
const STAYS_IN_WALLET = BigInt(10_000_000);

/** One name as the book has it: `entry` is `null` for a name that is not in it. `children` is what can be done with it. `asked` is false for the one that is there as the page opens. */
export function Listing(props: { readonly name: string; readonly entry: NameEntry | null; readonly yours: boolean; readonly asked?: boolean; readonly locale: Locale; readonly children: ReactNode }) {
  const { name, entry, yours, asked = true, locale, children } = props;
  const box = useRef<HTMLElement>(null);
  // A name pressed lower down in the book is answered up here. A page that opens stays at its top.
  useEffect(() => {
    if (asked) box.current?.scrollIntoView({ block: 'nearest' });
  }, [asked]);
  const state = entry?.state ?? 'free';
  return (
    <section className="book-listing" data-state={state} data-yours={yours} ref={box}>
      <div className="book-listing-main">
        <h2>{name}</h2>
        <p className="book-state">{stateWord(state, yours, locale)}</p>
        {entry === null ? <p>{t('name.freeLine', locale)}</p> : null}
        {entry?.state === 'running' ? (
          <>
            <CopyLine label={isContractAddress(entry.holder) ? t('name.contract', locale) : t('name.wallet', locale)} locale={locale} value={entry.holder} />
            <p>{t('name.until', locale, { moment: momentWords(entry.endsAt, locale) })}</p>
          </>
        ) : null}
        {entry?.state === 'ended' ? <p>{t('name.endedLine', locale, { ended: momentWords(entry.endsAt, locale), free: momentWords(entry.freeAt, locale) })}</p> : null}
        {entry?.state === 'free' ? <p>{yours ? t('name.freeAgainYours', locale) : t('name.freeAgain', locale)}</p> : null}
      </div>
      <div className="book-listing-act">{children}</div>
    </section>
  );
}

function stateWord(state: NameEntry['state'], yours: boolean, locale: Locale): string {
  if (state === 'free') return t('name.stateFree', locale);
  if (state === 'ended') return t('name.stateEnded', locale);
  return yours ? t('name.stateYours', locale) : t('name.stateTaken', locale);
}

export function NameResult({ contractId, name, desk, locale }: { readonly contractId: string; readonly name: string; readonly desk: NameDesk; readonly locale: Locale }) {
  const { state, again } = useReading(`${contractId} ${name}`, () => readEntry(contractId, name));
  useAskedAgain(desk.keepAsking, again);
  // Kept here and not beside the button: a change that goes through takes its own button away.
  const change = useChange(desk, (end) => refusalWords(end, true, locale));

  if (state.kind === 'problem') {
    return (
      <div className="book-missed">
        <NoticeLine kind="refused">{problemWords(state.reason, locale)}</NoticeLine>
        <Button onClick={() => void again(true)} variant="outline">
          {t('wallet.tryAgain', locale)}
        </Button>
      </div>
    );
  }
  if (state.kind !== 'read') {
    return (
      <section className="book-listing" data-state="reading">
        <div className="book-listing-main">
          <h2>{name}</h2>
          <p className="book-state" role="status">
            {t('name.looking', locale)}
          </p>
        </div>
      </section>
    );
  }

  const { entry } = state.value;
  const { wallet } = desk;
  const yours = wallet.kind === 'connected' && entry?.holder === wallet.address;
  const take = (address: string) => void change.start((onStage) => claimName(contractId, address, name, onStage), t('name.taken', locale));
  return (
    <Listing entry={entry} locale={locale} name={name} yours={yours}>
      {entry === null || entry.state === 'free' ? <Take desk={desk} locale={locale} name={name} onTake={take} wait={change.wait} /> : null}
      {entry?.state === 'running' && yours ? <p>{t('name.yoursLine', locale)}</p> : null}
      {entry?.state === 'running' && !yours ? (
        <Send
          desk={desk}
          holder={entry.holder}
          locale={locale}
          onEdit={change.clear}
          onSend={(address, amount, after) =>
            void change.start(
              (onStage) => sendToName(contractId, address, name, entry.holder, amount, onStage),
              t('name.sent', locale, { amount: amountWords(amount, locale), name, wallet: shortAddress(entry.holder) }),
              after,
            )
          }
          wait={change.wait}
        />
      ) : null}
      {state.missed === null ? null : <NoticeLine kind="flag">{problemWords(state.missed, locale)}</NoticeLine>}
      <OutcomeLine locale={locale} outcome={change.outcome} />
    </Listing>
  );
}

/** Why the connected wallet cannot take a free name now, or `null`. */
function cannotTake({ wallet, book, mine }: NameDesk, locale: Locale): string | null {
  if (wallet.kind === 'checking') return t('wallet.checking', locale);
  if (wallet.kind !== 'connected') return walletFirst(wallet, t('name.connectToTake', locale), locale);
  if (book === null || mine.kind === 'reading') return t('name.looking', locale);
  const own = mine.kind === 'read' ? mine.value.entry : null;
  if (own !== null && own.state !== 'free') return t('name.haveName', locale, { name: own.name });
  if (typeof wallet.testMoney !== 'bigint') return null;
  if (wallet.testMoney === BigInt(0)) return t('name.needsTestMoney', locale);
  // An old name that is free again gives its deposit back first, in the same change.
  const deposit = own === null ? book.deposit : BigInt(0);
  return wallet.testMoney < deposit + STAYS_IN_WALLET ? t('name.refused.tooLittle', locale) : null;
}

function Take({ name, desk, wait, onTake, locale }: { readonly name: string; readonly desk: NameDesk; readonly wait: ChangeWait | null; readonly onTake: (wallet: string) => void; readonly locale: Locale }) {
  const { wallet, book, mine } = desk;
  const stop = cannotTake(desk, locale);
  const old = mine.kind === 'read' ? mine.value.entry : null;
  return (
    <>
      {book === null ? null : (
        <p>
          {t('name.takeDeposit', locale, { amount: amountWords(book.deposit, locale) })} {book.daysKept === 1 ? t('name.takeOneDay', locale) : t('name.takeDays', locale, { days: String(book.daysKept) })}
        </p>
      )}
      {stop !== null || wallet.kind !== 'connected' ? (
        <p className="book-first">{stop}</p>
      ) : (
        <>
          {old === null || old.name === name ? null : <p>{t('name.oldComesBack', locale, { name: old.name })}</p>}
          <WaitButton busy={desk.busy} className="book-main-button" locale={locale} onClick={() => onTake(wallet.address)} wait={wait}>
            {t('name.takeAction', locale)}
          </WaitButton>
        </>
      )}
    </>
  );
}

function Send(props: {
  readonly desk: NameDesk;
  readonly holder: string;
  readonly wait: ChangeWait | null;
  /** The amount is written anew. */
  readonly onEdit: () => void;
  /** `after` runs once the payment went through, also when that is told late. */
  readonly onSend: (wallet: string, amount: bigint, after: () => void) => void;
  readonly locale: Locale;
}) {
  const { desk, locale } = props;
  const { wallet } = desk;
  const [typed, setTyped] = useState('');
  if (isContractAddress(props.holder)) return <p className="book-first">{t('name.heldByContract', locale)}</p>;
  if (wallet.kind === 'checking') return <p className="book-first">{t('wallet.checking', locale)}</p>;
  if (wallet.kind !== 'connected') return <p className="book-first">{walletFirst(wallet, t('name.connectToSend', locale), locale)}</p>;
  if (wallet.testMoney === BigInt(0)) return <p className="book-first">{t('name.needsTestMoney', locale)}</p>;

  const amount = readAmount(typed, locale);
  const tooMuch = amount.ok && typeof wallet.testMoney === 'bigint' && amount.stroops > wallet.testMoney;
  const wrong = typed.trim() === '' ? null : !amount.ok ? amountProblemWords(amount.problem, locale) : tooMuch ? problemWords('not-enough-test-money', locale) : null;
  const send = () => {
    if (!amount.ok || tooMuch || desk.busy) return;
    props.onSend(wallet.address, amount.stroops, () => setTyped(''));
  };
  return (
    <form
      className="book-form"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <label htmlFor="book-send-amount">{t('name.sendLabel', locale)}</label>
      <Input
        aria-describedby={wrong === null ? undefined : 'book-send-wrong'}
        aria-invalid={wrong !== null}
        autoComplete="off"
        disabled={desk.working}
        id="book-send-amount"
        inputMode="decimal"
        maxLength={24}
        onChange={(event: { target: { value: string } }) => {
          props.onEdit();
          setTyped(event.target.value);
        }}
        type="text"
        value={typed}
      />
      {wrong === null ? null : (
        <p className="book-wrong" id="book-send-wrong">
          {wrong}
        </p>
      )}
      <WaitButton busy={desk.busy || !amount.ok || tooMuch} className="book-main-button" locale={locale} type="submit" wait={props.wait}>
        {t('name.sendAction', locale)}
      </WaitButton>
      <p className="st-quiet">{t('name.sendNote', locale)}</p>
    </form>
  );
}
