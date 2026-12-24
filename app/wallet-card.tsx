'use client';

/**
 * The wallet card: the page's one wallet flow, built on the kit's own.
 *
 * It looks for Varial, connects it, shows the wallet's test XLM and offers
 * free test XLM. Each state is ordinary and has its words: inside Tellop's
 * preview (the hint to open the app in the browser), no Varial here, not
 * connected, set to another network, no test XLM yet.
 *
 * The rest of the page builds on this card instead of asking Varial
 * itself: the card tells the page where the wallet stands (`onWallet`,
 * `wallet-seen.ts`), reads the wallet's test XLM again when the page says a
 * change moved some (`readAgain`), and shares the button that shows a change's
 * steps ({@link WaitButton}) and the line that says how it ended
 * ({@link OutcomeLine}).
 *
 * {@link WalletCard} keeps the state and does the work; {@link WalletCardView}
 * draws one state of it, and only draws, so a check can draw every state.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';

import { formatDecimal } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { connectWallet, freighterStatus, insideTellopPreview } from '../lib/stellar/freighter.ts';
import type { ConnectResult } from '../lib/stellar/freighter.ts';
import { fundWithTestMoney } from '../lib/stellar/friendbot.ts';
import { loadBalances } from '../lib/stellar/horizon.ts';
import { balanceToStroops, explorerTxUrl, formatTestMoney } from '../lib/stellar/network.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';

import { NoticeLine } from './notice-line.tsx';
import { shortAddress } from './short-address.ts';
import { problemWords } from './stellar-problems.ts';
import { walletAtLoad } from './wallet-at-load.ts';
import { walletSeen } from './wallet-seen.ts';
import type { WalletSeen } from './wallet-seen.ts';
import { waitView, watchChanges } from './wallet-wait.ts';
import type { ChangeWait } from './wallet-wait.ts';

const VARIAL_SITE = 'https://varialwallet.com/';

/** Where the card's wallet stands. */
export type Wallet =
  | { readonly kind: 'checking' }
  | { readonly kind: 'preview' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'ready'; readonly problem: StellarProblem | null }
  | { readonly kind: 'connecting' }
  | { readonly kind: 'wrong-network'; readonly address: string; readonly busy: boolean }
  | { readonly kind: 'connected'; readonly address: string };

/** The card's reading of the connected wallet's test XLM. */
export type Balance =
  | { readonly kind: 'reading' }
  | { readonly kind: 'not-funded' }
  | { readonly kind: 'funded'; readonly testMoney: string }
  | { readonly kind: 'problem'; readonly reason: StellarProblem };

/**
 * How a change ended, for {@link OutcomeLine}. One that did not go ahead shows
 * the kit's words for its `reason`, or its own `words` when it has any (a
 * refusal of the app's contract, said in the app's own words).
 */
export type Outcome =
  | { readonly ok: true; readonly hash: string | null; readonly words: string }
  | { readonly ok: false; readonly reason: StellarProblem; readonly hash: string | null; readonly words?: string };

function afterConnect(answer: ConnectResult): Wallet {
  if (answer.ok) return { kind: 'connected', address: answer.address };
  if (answer.reason === 'wrong-network') return { kind: 'wrong-network', address: answer.address, busy: false };
  if (answer.reason === 'wallet-missing') return { kind: 'missing' };
  if (answer.reason === 'open-in-browser') return { kind: 'preview' };
  return { kind: 'ready', problem: answer.reason };
}

function testMoneyWords(amount: string, locale: Locale): string {
  const stroops = balanceToStroops(amount);
  const readable = stroops === null ? amount : formatDecimal(formatTestMoney(stroops), locale);
  return t('stellar.testMoney', locale, { amount: readable });
}

/** One button's wait (`wallet-wait.ts`): followed while the button is on the page, ended however its work ends. */
export function useWait() {
  const [wait, setWait] = useState<ChangeWait | null>(null);
  const [watch] = useState(() => watchChanges(setWait));
  useEffect(() => {
    watch.start();
    return watch.stop;
  }, [watch]);
  return { wait, run: watch.run };
}

/**
 * A button for a change: while its work is underway it shows a working mark
 * and the step in words, and under it the lines about Varial's own window.
 * `busy` rests it (another change is underway, or it cannot be pressed now).
 */
export function WaitButton(props: {
  readonly wait: ChangeWait | null;
  readonly locale: Locale;
  readonly busy: boolean;
  readonly variant?: 'outline';
  readonly size?: 'sm' | 'lg';
  readonly className?: string;
  readonly onClick?: () => void;
  readonly type?: 'submit';
  readonly children: ReactNode;
}) {
  const view = waitView(props.wait, props.locale);
  return (
    <div className="flex flex-col items-start">
      <Button className={props.className} disabled={props.busy} onClick={props.onClick} size={props.size} type={props.type ?? 'button'} variant={props.variant}>
        {view.working ? (
          <Spinner
            aria-hidden="true"
            aria-label={undefined}
            className="motion-reduce:animate-none"
            data-icon="inline-start"
            role={undefined}
          />
        ) : null}
        {view.step ?? props.children}
      </Button>
      <div aria-atomic="false" role="status">
        {view.lines.map((line) => (
          <p className="m-0 mt-2 text-sm text-muted-foreground" key={line}>
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}

/** How a change ended, in words, with a link to see it on Stellar Expert where there is something to see (never inside Tellop's preview). */
export function OutcomeLine({ outcome, locale }: { readonly outcome: Outcome | null; readonly locale: Locale }) {
  if (outcome === null) return null;
  const link = outcome.hash !== null && !insideTellopPreview() ? explorerTxUrl(outcome.hash) : null;
  return (
    <div className="flex flex-col items-start gap-1">
      {outcome.ok ? <NoticeLine kind="done">{outcome.words}</NoticeLine> : <NoticeLine kind="refused">{outcome.words ?? problemWords(outcome.reason, locale)}</NoticeLine>}
      {link === null ? null : (
        <a className="st-link" href={link} rel="noopener noreferrer" target="_blank">
          {t('wallet.seeOnExplorer', locale)}
        </a>
      )}
    </div>
  );
}

export function WalletCard({
  locale,
  onWallet,
  readAgain = 0,
}: {
  readonly locale: Locale;
  /** Told where the wallet stands, each time that changes. */
  readonly onWallet?: (seen: WalletSeen) => void;
  /** A count the page raises after a change that moved test XLM: the card then reads the wallet's test XLM once more. */
  readonly readAgain?: number;
}) {
  const [wallet, setWallet] = useState<Wallet>({ kind: 'checking' });
  const [balance, setBalance] = useState<Balance>({ kind: 'reading' });
  const [fundingProblem, setFundingProblem] = useState<StellarProblem | null>(null);
  const [fundingOutcome, setFundingOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const connectWait = useWait();
  const fundingWait = useWait();
  const balanceTurn = useRef(0);

  const readBalance = useCallback((address: string, keep: boolean) => {
    balanceTurn.current += 1;
    const turn = balanceTurn.current;
    if (!keep) setBalance({ kind: 'reading' });
    void loadBalances(address).then((answer) => {
      if (turn !== balanceTurn.current) return;
      if (!answer.ok) setBalance({ kind: 'problem', reason: answer.reason });
      else setBalance(answer.state === 'funded' ? { kind: 'funded', testMoney: answer.testMoney } : { kind: 'not-funded' });
    });
  }, []);

  // A wallet that already allowed this page is there at once; the wallet's window opens only on a press.
  useEffect(() => {
    if (insideTellopPreview()) {
      setWallet({ kind: 'preview' });
      return undefined;
    }
    let wanted = true;
    void freighterStatus().then((status) => {
      if (!wanted) return;
      const found = walletAtLoad(status);
      setWallet(found);
      if (found.kind === 'connected') readBalance(found.address, false);
    });
    return () => {
      wanted = false;
    };
  }, [readBalance]);

  useEffect(() => {
    onWallet?.(walletSeen(wallet, balance));
  }, [wallet, balance, onWallet]);

  const connectedAddress = wallet.kind === 'connected' ? wallet.address : null;
  const readAgainSeen = useRef(readAgain);
  useEffect(() => {
    if (readAgain === readAgainSeen.current) return;
    readAgainSeen.current = readAgain;
    if (connectedAddress !== null) readBalance(connectedAddress, true);
  }, [readAgain, connectedAddress, readBalance]);

  const connect = async () => {
    setWallet(wallet.kind === 'wrong-network' ? { ...wallet, busy: true } : { kind: 'connecting' });
    const answer = await connectWait.run((onStage) => {
      onStage('connecting');
      return connectWallet();
    });
    const next = afterConnect(answer);
    setWallet(next);
    if (next.kind === 'connected') readBalance(next.address, false);
  };

  const getTestMoney = async (address: string) => {
    setFundingProblem(null);
    const answer = await fundingWait.run((onStage) => {
      onStage('funding');
      return fundWithTestMoney(address);
    }, setBusy);
    setFundingProblem(answer.ok ? null : answer.reason);
    if (!answer.ok) return;
    if (answer.state === 'funded') setFundingOutcome({ ok: true, hash: answer.hash, words: t('wallet.funded', locale) });
    readBalance(address, true);
  };

  return (
    <WalletCardView
      balance={balance}
      busy={busy}
      connectWait={connectWait.wait}
      fundingOutcome={fundingOutcome}
      fundingProblem={fundingProblem}
      fundingWait={fundingWait.wait}
      locale={locale}
      onConnect={connect}
      onGetTestMoney={getTestMoney}
      onReadBalance={readBalance}
      wallet={wallet}
    />
  );
}

/** One state of the wallet card, drawn. Each press goes back to {@link WalletCard}, which does the work. */
export function WalletCardView(props: {
  readonly locale: Locale;
  readonly wallet: Wallet;
  readonly balance: Balance;
  /** Why free test XLM could not be added, if it could not. */
  readonly fundingProblem: StellarProblem | null;
  /** The line that says free test XLM was added. */
  readonly fundingOutcome: Outcome | null;
  /** Free test XLM is on its way: its button rests. */
  readonly busy: boolean;
  readonly connectWait: ChangeWait | null;
  readonly fundingWait: ChangeWait | null;
  /** "Connect your wallet" and "Check again". */
  readonly onConnect: () => void;
  /** "Get test XLM", for the connected wallet's address. */
  readonly onGetTestMoney: (address: string) => Promise<void> | void;
  /** "Try again" after the wallet's test XLM could not be read: reads it afresh (`keep` false shows "Reading…"). */
  readonly onReadBalance: (address: string, keep: boolean) => void;
}) {
  const { locale, wallet, balance } = props;
  return (
    <Card className="st-card" data-stellar-wallet-panel="">
      <CardHeader>
        <CardTitle>
          <h2>{t('wallet.title', locale)}</h2>
        </CardTitle>
        {/* What connecting is for: said until a wallet is connected, then the card shows the wallet itself. */}
        {wallet.kind === 'connected' ? null : <CardDescription>{t('wallet.introStart', locale)}</CardDescription>}
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {wallet.kind === 'checking' ? (
          <p className="m-0 text-muted-foreground" role="status">
            {t('wallet.checking', locale)}
          </p>
        ) : null}

        {wallet.kind === 'preview' ? <p className="m-0">{problemWords('open-in-browser', locale)}</p> : null}

        {wallet.kind === 'missing' ? (
          <div className="flex flex-col items-start gap-3">
            <p className="m-0">{problemWords('wallet-missing', locale)}</p>
            <div className="flex flex-wrap items-center gap-4">
              <Button disabled>{t('wallet.connect', locale)}</Button>
              <a className="st-link" href={VARIAL_SITE} rel="noopener noreferrer" target="_blank">
                {t('wallet.getFreighter', locale)}
              </a>
            </div>
          </div>
        ) : null}

        {wallet.kind === 'ready' || wallet.kind === 'connecting' ? (
          <div className="flex flex-col items-start gap-3">
            {wallet.kind === 'ready' && wallet.problem !== null ? <NoticeLine kind="refused">{problemWords(wallet.problem, locale)}</NoticeLine> : null}
            <WaitButton busy={wallet.kind === 'connecting'} locale={locale} onClick={props.onConnect} wait={props.connectWait}>
              {t('wallet.connect', locale)}
            </WaitButton>
          </div>
        ) : null}

        {wallet.kind === 'wrong-network' ? (
          <div className="flex flex-col items-start gap-3">
            <p className="m-0 text-sm" title={wallet.address}>
              {t('wallet.address', locale)}: {shortAddress(wallet.address)}
            </p>
            <NoticeLine kind="flag">{t('wallet.wrongNetwork', locale)}</NoticeLine>
            <WaitButton busy={wallet.busy} locale={locale} onClick={props.onConnect} variant="outline" wait={props.connectWait}>
              {t('wallet.checkAgain', locale)}
            </WaitButton>
          </div>
        ) : null}

        {wallet.kind === 'connected' ? (
          <>
            <dl className="st-wallet-facts">
              <dt>{t('wallet.address', locale)}</dt>
              <dd title={wallet.address}>{shortAddress(wallet.address)}</dd>
              <dt>{t('wallet.balance', locale)}</dt>
              <dd className="st-wallet-balance">
                {balance.kind === 'funded' ? testMoneyWords(balance.testMoney, locale) : null}
                {balance.kind === 'not-funded' ? testMoneyWords('0', locale) : null}
                {balance.kind === 'reading' ? (
                  <span className="text-muted-foreground" role="status">
                    {t('wallet.balanceReading', locale)}
                  </span>
                ) : null}
              </dd>
            </dl>

            <OutcomeLine locale={locale} outcome={props.fundingOutcome} />

            {balance.kind === 'not-funded' ? (
              <div className="flex flex-col items-start gap-3">
                {props.fundingProblem === null ? null : <NoticeLine kind="refused">{problemWords(props.fundingProblem, locale)}</NoticeLine>}
                <WaitButton busy={props.busy} locale={locale} onClick={() => void props.onGetTestMoney(wallet.address)} wait={props.fundingWait}>
                  {t('wallet.getTestMoney', locale)}
                </WaitButton>
              </div>
            ) : null}

            {balance.kind === 'problem' ? (
              <div className="flex flex-col items-start gap-3">
                <NoticeLine kind="refused">{problemWords(balance.reason, locale)}</NoticeLine>
                <Button onClick={() => props.onReadBalance(wallet.address, false)} variant="outline">
                  {t('wallet.tryAgain', locale)}
                </Button>
              </div>
            ) : null}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
