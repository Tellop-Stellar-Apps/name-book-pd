/** `app/reading.ts`: what is asked, when, and which answer the page keeps. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

const { openReading } = await import('../app/reading.ts');

/** A question whose answers this check gives by hand, in any order. */
function byHand() {
  const waiting = [];
  return { ask: () => new Promise((answer) => waiting.push(answer)), waiting };
}
const soon = () => new Promise((done) => setTimeout(done, 0));

test('nothing is asked until there is something to ask about, and the same thing is asked once', async () => {
  const reading = openReading();
  const hand = byHand();
  assert.equal(reading.state().kind, 'off');
  assert.equal(await reading.again(), null);
  reading.about(null, hand.ask);
  assert.equal(hand.waiting.length, 0);
  reading.about('one', hand.ask);
  reading.about('one', hand.ask);
  assert.equal(hand.waiting.length, 1);
  assert.equal(reading.state().kind, 'reading');
  hand.waiting[0]({ ok: true, figure: 1 });
  await soon();
  assert.equal(reading.state().value.figure, 1);
});

test('an answer that arrives after a newer question is dropped', async () => {
  const reading = openReading();
  const hand = byHand();
  reading.about('one', hand.ask);
  reading.about('two', hand.ask);
  hand.waiting[1]({ ok: true, figure: 2 });
  await soon();
  hand.waiting[0]({ ok: true, figure: 1 });
  await soon();
  assert.equal(reading.state().value.figure, 2);
  void reading.again();
  reading.about(null, hand.ask);
  hand.waiting[2]({ ok: true, figure: 3 });
  await soon();
  assert.equal(reading.state().kind, 'off');
});

test('the last good answer stays while it is asked again, and a miss says why', async () => {
  const reading = openReading();
  const hand = byHand();
  reading.about('one', hand.ask);
  hand.waiting[0]({ ok: true, figure: 1 });
  await soon();
  const again = reading.again();
  assert.equal(reading.state().kind, 'read');
  hand.waiting[1]({ ok: false, reason: 'unreachable' });
  assert.equal(await again, null);
  assert.equal(reading.state().value.figure, 1);
  assert.equal(reading.state().missed, 'unreachable');
  const fresh = reading.again(true);
  assert.equal(reading.state().kind, 'reading');
  hand.waiting[2]({ ok: false, reason: 'busy' });
  await fresh;
  assert.deepEqual(reading.state(), { kind: 'problem', reason: 'busy' });
});

test('the reading says what its state is about, so another question never gets its answer', async () => {
  const reading = openReading();
  const hand = byHand();
  assert.equal(reading.asked(), null);
  reading.about('one', hand.ask);
  hand.waiting[0]({ ok: true, figure: 1 });
  await soon();
  assert.equal(reading.asked(), 'one');
  reading.about('two', hand.ask);
  assert.equal(reading.asked(), 'two');
  assert.equal(reading.state().kind, 'reading');
});
