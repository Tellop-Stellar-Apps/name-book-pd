import { insideTellopPreview } from '../lib/stellar/freighter.ts';
import type { WalletStatus } from '../lib/stellar/freighter.ts';

export type WalletAtLoad =
  | { readonly kind: 'preview' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'ready'; readonly problem: null }
  | { readonly kind: 'wrong-network'; readonly address: string; readonly busy: false }
  | { readonly kind: 'connected'; readonly address: string };

export function walletAtLoad(status: WalletStatus): WalletAtLoad {
  if (insideTellopPreview()) return { kind: 'preview' };
  if (!status.available) return { kind: 'missing' };
  if (!status.connected) return { kind: 'ready', problem: null };
  if (status.network !== 'testnet') return { kind: 'wrong-network', address: status.address, busy: false };
  return { kind: 'connected', address: status.address };
}
