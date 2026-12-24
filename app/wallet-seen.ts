/**
 * What the rest of the page may know about the wallet.
 *
 * The wallet card (`wallet-card.tsx`) is the page's one wallet flow: it looks
 * for Varial, connects it, reads its test XLM and offers free test XLM. The
 * rest of the page needs only this much of what the card knows: where the
 * wallet stands and, once it is connected, its address and its test XLM. The
 * card tells the page through {@link walletSeen} each time either changes.
 *
 * Pure, so it can be checked without a browser (`tests/wallet-seen.test.mjs`).
 */

import { balanceToStroops } from '../lib/stellar/network.ts';

/** Where the wallet stands, as the page sees it. */
export type WalletSeen =
  /** Still looking; inside Tellop's preview; no Varial in this browser; not connected yet; set to another network. */
  | { readonly kind: 'checking' | 'preview' | 'missing' | 'not-connected' | 'wrong-network' }
  /**
   * Connected. `testMoney` is the wallet's test XLM in its smallest units,
   * `'reading'` until it is read, or `'unread'` when the reading failed (the
   * card says why and offers "Try again").
   */
  | { readonly kind: 'connected'; readonly address: string; readonly testMoney: bigint | 'reading' | 'unread' };

/** The card's own wallet state, as far as this file reads it. */
type CardWallet =
  | { readonly kind: 'checking' | 'preview' | 'missing' | 'ready' | 'connecting' | 'wrong-network' }
  | { readonly kind: 'connected'; readonly address: string };

/** The card's own reading of the wallet's test XLM, as far as this file reads it. */
type CardBalance =
  | { readonly kind: 'reading' | 'not-funded' | 'problem' }
  | { readonly kind: 'funded'; readonly testMoney: string };

/** What the page sees of the card's `wallet` and `balance`. A wallet with no test XLM yet has 0. */
export function walletSeen(wallet: CardWallet, balance: CardBalance): WalletSeen {
  if (wallet.kind === 'ready' || wallet.kind === 'connecting') return { kind: 'not-connected' };
  if (wallet.kind !== 'connected') return { kind: wallet.kind };
  const connected = (testMoney: bigint | 'reading' | 'unread'): WalletSeen => ({ kind: 'connected', address: wallet.address, testMoney });
  if (balance.kind === 'funded') return connected(balanceToStroops(balance.testMoney) ?? 'unread');
  if (balance.kind === 'not-funded') return connected(BigInt(0));
  return connected(balance.kind === 'problem' ? 'unread' : 'reading');
}
