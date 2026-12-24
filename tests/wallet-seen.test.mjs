/** What the page may know about the wallet card's wallet (`app/wallet-seen.ts`). */

import assert from 'node:assert/strict';
import { test } from 'node:test';

const { walletSeen } = await import('../app/wallet-seen.ts');

test('the page sees where the wallet stands, and its test XLM only once it is read', () => {
  const address = 'GABC';
  const connected = { kind: 'connected', address };
  assert.deepEqual(walletSeen({ kind: 'ready' }, { kind: 'reading' }), { kind: 'not-connected' });
  assert.deepEqual(walletSeen({ kind: 'connecting' }, { kind: 'reading' }), { kind: 'not-connected' });
  assert.deepEqual(walletSeen({ kind: 'preview' }, { kind: 'reading' }), { kind: 'preview' });
  assert.deepEqual(walletSeen(connected, { kind: 'reading' }), { ...connected, testMoney: 'reading' });
  assert.deepEqual(walletSeen(connected, { kind: 'problem' }), { ...connected, testMoney: 'unread' });
  assert.deepEqual(walletSeen(connected, { kind: 'not-funded' }), { ...connected, testMoney: BigInt(0) });
  assert.deepEqual(walletSeen(connected, { kind: 'funded', testMoney: '2.5000000' }), { ...connected, testMoney: BigInt(25_000_000) });
});
