'use client';

import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { fundWithTestMoney } from '../lib/stellar/friendbot.ts';
import { loadBalances } from '../lib/stellar/horizon.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';

import { problemWords } from './stellar-problems.ts';
import { waitView, watchChanges } from './wallet-wait.ts';
import type { ChangeWait } from './wallet-wait.ts';

type TestMoneyState =
  | { readonly kind: 'reading' }
  | { readonly kind: 'has-some' }
  | { readonly kind: 'unread'; readonly problem: StellarProblem }
  | { readonly kind: 'has-none'; readonly problem: StellarProblem | null }
  | { readonly kind: 'funded' };

export function TestMoney({
  address,
  locale,
  onFunded,
}: {
  readonly address: string;
  readonly locale: Locale;
  readonly onFunded?: () => void;
}) {
  const [state, setState] = useState<TestMoneyState>({ kind: 'reading' });
  const [wait, setWait] = useState<ChangeWait | null>(null);
  const [watch] = useState(() => watchChanges(setWait));
  const [busy, setBusy] = useState(false);
  const [turn, setTurn] = useState(0);
  const current = useRef(address);

  useEffect(() => {
    current.current = address;
  }, [address]);

  useEffect(() => {
    watch.start();
    return watch.stop;
  }, [watch]);

  useEffect(() => {
    let wanted = true;
    setState({ kind: 'reading' });
    void loadBalances(address).then((answer) => {
      if (!wanted) return;
      if (!answer.ok) setState({ kind: 'unread', problem: answer.reason });
      else setState(answer.state === 'not-funded' ? { kind: 'has-none', problem: null } : { kind: 'has-some' });
    });
    return () => {
      wanted = false;
    };
  }, [address, turn]);

  const getTestMoney = async () => {
    const asked = address;
    const answer = await watch.run((onStage) => {
      onStage('funding');
      return fundWithTestMoney(asked);
    }, setBusy);
    if (current.current !== asked) return;
    if (!answer.ok) {
      setState({ kind: 'has-none', problem: answer.reason });
      return;
    }
    setState(answer.state === 'funded' ? { kind: 'funded' } : { kind: 'has-some' });
    onFunded?.();
  };

  if (state.kind === 'funded') {
    return (
      <p className="m-0 text-sm" role="status">
        {t('wallet.funded', locale)}
      </p>
    );
  }
  if (state.kind === 'unread') {
    return (
      <div className="flex flex-col items-start gap-2" data-stellar-test-money="">
        <p className="m-0 text-sm" role="alert">
          {problemWords(state.problem, locale)}
        </p>
        <Button onClick={() => setTurn((count) => count + 1)} type="button" variant="outline">
          {t('wallet.tryAgain', locale)}
        </Button>
      </div>
    );
  }
  if (state.kind !== 'has-none') return null;
  const view = waitView(wait, locale);
  return (
    <div className="flex flex-col items-start gap-2" data-stellar-test-money="">
      <p className="m-0 text-sm">{problemWords('not-funded', locale)}</p>
      <Button disabled={busy} onClick={() => void getTestMoney()} type="button" variant="outline">
        {view.working ? (
          <Spinner
            aria-hidden="true"
            aria-label={undefined}
            className="motion-reduce:animate-none"
            data-icon="inline-start"
            role={undefined}
          />
        ) : null}
        {view.step ?? t('wallet.getTestMoney', locale)}
      </Button>
      {state.problem === null ? null : (
        <p className="m-0 text-sm text-destructive" role="alert">
          {problemWords(state.problem, locale)}
        </p>
      )}
    </div>
  );
}
