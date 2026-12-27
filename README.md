# splitline

[![CI](https://github.com/OstvarH/splitline/actions/workflows/ci.yml/badge.svg)](https://github.com/OstvarH/splitline/actions/workflows/ci.yml)

Real estate commission splits to the cent, in TypeScript, with the working shown.

**[Open the live demo](https://ostvarh.github.io/splitline/)**, change the deal and follow the money.

[![A commission flowing to two agents, their office and a referral](docs/demo.png)](https://ostvarh.github.io/splitline/)

## What it handles

- Commission in price bands, such as 7% of the first 100,000 and 3% of the rest.
- A referral to another brokerage, taken off the top.
- Several agents on one deal, each with their own split, yearly cap and fees.
- Sales tax on every part, including agents who do not charge it.
- A deposit in trust that pays the bill first, with the rest going back to the client.
- An agent whose fees are more than the commission, who then owes the office.

## Use it

```ts
import { parseMoney, settle } from './src/index.ts';

const result = settle({
  price: parseMoney('860,000.00'),
  commission: [{ rate: 250 }], // basis points: 2.5%
  tax: 1300,
  referral: { name: 'Harbour Realty', rate: 1500 },
  agents: [
    { name: 'Ava', share: 60, keeps: 8000, cap: { limit: 1_500_000n, used: 1_380_000n } },
    { name: 'Ben', share: 40, keeps: 7000 },
  ],
});

result.agents[0].steps[1];
// "The office takes 20%: 2,193.00, but only 1,200.00 is left under the yearly cap"
result.journal; // a balanced journal entry
```

## No lost cents

Money is `bigint`. Shares are divided by largest remainder, so the parts always add up to the whole.
The tests settle 5,000 random deals and check that each journal balances and that everything the
client pays ends up with the referrer, an agent, the office or the tax authority.

Tax rules differ by place. This shows a method and is not tax advice.

## Develop

```sh
pnpm install
pnpm check   # lint, types, tests, build and demo site
```

Node 22.18 or later. No runtime dependencies. MIT licence.
