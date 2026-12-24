import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';

import { problemWords } from './stellar-problems.ts';
import type { WalletSeen } from './wallet-seen.ts';

/** What a person without a connected wallet has to do first. `connect` is this part's own way to ask for it, where pressing Connect is enough. */
export function walletFirst(wallet: WalletSeen, connect: string, locale: Locale): string {
  if (wallet.kind === 'preview') return problemWords('open-in-browser', locale);
  if (wallet.kind === 'missing') return problemWords('wallet-missing', locale);
  return wallet.kind === 'wrong-network' ? t('wallet.wrongNetwork', locale) : connect;
}
