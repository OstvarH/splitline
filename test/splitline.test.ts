import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Agent, allocate, type Deal, parseMoney, percentOf, settle } from '../src/index.ts';
import { random } from './random.ts';

const $ = parseMoney;
const sum = (values: bigint[]) => values.reduce((a, b) => a + b, 0n);
const agent = (more: Partial<Agent> = {}): Agent => ({
  name: 'Ava',
  share: 1,
  keeps: 8000,
  ...more,
});
const deal = (more: Partial<Deal> = {}): Deal => ({
  price: $('800,000.00'),
  commission: [{ rate: 250 }],
  tax: 1300,
  agents: [agent()],
  ...more,
});

test('a plain deal, checked by hand', () => {
  const s = settle(deal());
  assert.equal(s.commission, $('20,000.00'));
  assert.equal(s.tax, $('2,600.00'));
  assert.equal(s.office, $('4,000.00'));
  assert.equal(s.agents[0]!.net, $('18,080.00')); // 16,000 and 13% tax
  assert.equal(s.taxToRemit, $('520.00')); // 2,600 collected less 2,080 paid
});

test('commission bands apply only to their own part of the price', () => {
  const commission = [{ upTo: $('100,000.00'), rate: 700 }, { rate: 300 }];
  assert.equal(settle(deal({ commission })).commission, $('28,000.00'));
  assert.equal(settle(deal({ commission, price: $('60,000.00') })).commission, $('4,200.00'));
});

test('the office stops taking its side at the yearly cap', () => {
  const run = (used: string) =>
    settle(deal({ agents: [agent({ cap: { limit: $('15,000.00'), used: $(used) } })] })).agents[0]!;
  assert.equal(run('5,000.00').office, $('4,000.00'));
  assert.equal(run('14,000.00').office, $('1,000.00'));
  assert.equal(run('15,000.00').office, 0n);
  assert.equal(run('16,000.00').office, 0n);
});

test('the referral comes off the top, before the agents share', () => {
  const s = settle(deal({ referral: { name: 'Harbour Realty', rate: 2500 } }));
  assert.equal(s.referral, $('5,000.00'));
  assert.equal(s.agents[0]!.gross, $('15,000.00'));
});

test('fees and their tax come out of the agent side', () => {
  const fees = [
    { name: 'Desk fee', amount: $('100.00') },
    { name: 'Marketing', rate: 100 },
  ];
  const a = settle(deal({ agents: [agent({ fees })] })).agents[0]!;
  assert.deepEqual(
    a.fees.map((f) => f.amount),
    [$('100.00'), $('160.00')],
  );
  assert.equal(a.net, $('17,786.20')); // 18,080 less 260 and its 33.80 tax
});

test('an agent whose fees are more than the commission owes the office', () => {
  const s = settle(
    deal({
      price: $('1,000.00'),
      agents: [agent({ fees: [{ name: 'Desk fee', amount: $('100.00') }] })],
    }),
  );
  assert.ok(s.agents[0]!.net < 0n);
  assert.ok(s.journal.some((l) => l.account === 'Due from Ava' && l.debit > 0n));
});

test('the deposit pays the bill first and the rest goes back', () => {
  const big = settle(deal({ deposit: $('50,000.00') }));
  assert.deepEqual(
    [big.fromTrust, big.fromClient, big.backToClient],
    [$('22,600.00'), 0n, $('27,400.00')],
  );
  const small = settle(deal({ deposit: $('10,000.00') }));
  assert.deepEqual(
    [small.fromTrust, small.fromClient, small.backToClient],
    [$('10,000.00'), $('12,600.00'), 0n],
  );
});

test('an agent who does not charge tax is paid without it', () => {
  assert.equal(
    settle(deal({ agents: [agent({ chargesTax: false })] })).agents[0]!.net,
    $('16,000.00'),
  );
});

test('dividing never makes or loses a cent', () => {
  assert.deepEqual(allocate(100n, [1, 1, 1]), [34n, 33n, 33n]);
  assert.deepEqual(allocate(1n, [1, 3]), [0n, 1n]);
  assert.equal(percentOf(5n, 1000), 1n);
  assert.throws(() => allocate(1n, [0]), RangeError);
});

test('bad deals are refused', () => {
  const bad: [Partial<Deal>, RegExp][] = [
    [{ price: 0n }, /price/],
    [{ tax: 13.5 }, /tax/],
    [{ commission: [] }, /commission/],
    [{ commission: [{ rate: 500 }, { rate: 300 }] }, /last commission band/],
    [{ commission: [{ upTo: 5n, rate: 1 }, { upTo: 5n, rate: 1 }, { rate: 1 }] }, /go up/],
    [{ agents: [] }, /agent/],
    [{ agents: [agent(), agent()] }, /same name/],
    [{ agents: [agent({ share: 0 })] }, /share/],
    [{ agents: [agent({ fees: [{ name: 'Desk fee', amount: -1n }] })] }, /Desk fee/],
  ];
  for (const [change, message] of bad) assert.throws(() => settle(deal(change)), message);
});

test('5,000 random deals: every cent is accounted for and every journal balances', () => {
  const rng = random(2026);
  const int = (max: number) => Math.floor(rng() * max);
  const maybe = <T>(make: () => T) => (rng() < 0.5 ? make() : undefined);
  for (let round = 0; round < 5000; round++) {
    const price = BigInt(1 + int(300_000_000));
    const referral = maybe(() => ({ name: 'Other office', rate: int(10_001) }));
    const agents = Array.from({ length: 1 + int(4) }, (_, i): Agent => {
      const cap = maybe(() => ({ limit: BigInt(int(2_000_000)), used: BigInt(int(2_000_000)) }));
      return {
        name: `Agent ${i}`,
        share: 1 + int(100),
        keeps: int(10_001),
        chargesTax: rng() < 0.7,
        fees: [
          { name: 'Flat', amount: BigInt(int(50_000)) },
          { name: 'Rate', rate: int(2000) },
        ],
        ...(cap && { cap }),
      };
    });
    const s = settle({
      price,
      commission: [{ upTo: BigInt(1 + int(50_000_000)), rate: int(1000) }, { rate: int(1000) }],
      tax: int(2000),
      deposit: BigInt(int(20_000_000)),
      agents,
      ...(referral && { referral }),
    });
    const where = `round ${round}`;
    assert.equal(sum(s.journal.map((l) => l.debit)), sum(s.journal.map((l) => l.credit)), where);
    assert.equal(s.referral + sum(s.agents.map((a) => a.gross)), s.commission, where);
    // Everything the client pays ends up with the referrer, an agent, the office or the tax office.
    const referralTax = referral
      ? s.journal.find((l) => l.account === 'Payable to Other office')
      : undefined;
    const paidOut = (referralTax?.credit ?? 0n) + sum(s.agents.map((a) => a.net));
    assert.equal(paidOut + s.office + s.taxToRemit, s.commission + s.tax, where);
    s.agents.forEach((a, i) => {
      const cap = agents[i]!.cap;
      assert.ok(a.office >= 0n && a.office <= a.gross, where);
      if (cap) assert.ok(a.office <= (cap.limit > cap.used ? cap.limit - cap.used : 0n), where);
    });
  }
});
