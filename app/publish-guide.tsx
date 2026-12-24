'use client';

/**
 * What goes into each value on Tellop's Stellar page before this app's
 * contract is published. Tellop shows a value by its input's name with a
 * capital and spaces ("Money contract"), in every language, so the guide does too.
 */

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';

import { CopyLine } from './copy-line.tsx';
import type { WalletSeen } from './wallet-seen.ts';

export type GuideValue = {
  /** The constructor input's name, as the contract has it. */
  readonly input: string;
  /** What it is and whose it is, in the page's language. */
  readonly words: string;
  /** An address to carry over: the connected wallet's own, a fixed one, or none. */
  readonly copy?: 'own-wallet' | { readonly address: string };
};

/** The name Tellop's Stellar page shows for an input. */
export function valueLabel(input: string): string {
  const spaced = input.replaceAll('_', ' ');
  return `${spaced.charAt(0).toUpperCase()}${spaced.slice(1)}`;
}

export function PublishGuide(props: { readonly locale: Locale; readonly values: readonly GuideValue[]; readonly wallet: WalletSeen }) {
  const { locale, wallet } = props;
  return (
    <section aria-labelledby="before-publishing" className="st-guide">
      <h2 className="font-heading" id="before-publishing">
        {t('guide.title', locale)}
      </h2>
      <p className="st-quiet">{t('guide.intro', locale)}</p>
      <ol className="st-guide-values">
        {props.values.map((value) => (
          <li key={value.input}>
            <h3>{valueLabel(value.input)}</h3>
            <p>{value.words}</p>
            {value.copy === 'own-wallet' && wallet.kind === 'connected' ? (
              <CopyLine label={t('guide.yourAddress', locale)} locale={locale} value={wallet.address} />
            ) : null}
            {value.copy === 'own-wallet' && wallet.kind !== 'connected' ? <p className="st-quiet">{t('guide.connectFirst', locale)}</p> : null}
            {typeof value.copy === 'object' ? <CopyLine label={t('guide.ifEmpty', locale)} locale={locale} value={value.copy.address} /> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
