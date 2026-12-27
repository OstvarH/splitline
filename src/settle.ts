import { allocate, percentOf, WHOLE } from './exact.ts';
import { formatMoney } from './money.ts';

/** One band of the commission: its rate applies up to this price. The last band has no limit. */
export interface Tier {
  upTo?: bigint;
  rate: number;
}

export type Fee = { name: string } & ({ amount: bigint } | { rate: number });

export interface Agent {
  name: string;
  /** Weight of this agent's part of the deal. Two equal partners can be 1 and 1. */
  share: number;
  /** The part of their commission the agent keeps, in basis points. The office takes the rest. */
  keeps: number;
  /** The most the office takes from this agent in a year, and what it has taken so far. */
  cap?: { limit: bigint; used: bigint };
  /** Taken from the agent's side after the split. A rate is a share of the agent's commission. */
  fees?: Fee[];
  /** Whether the agent charges sales tax. Default: true. */
  chargesTax?: boolean;
}

/** Money is in whole cents and rates are in basis points. */
export interface Deal {
  price: bigint;
  commission: Tier[];
  /** Sales tax, for example 1300 for Ontario's 13% HST. */
  tax: number;
  /** Paid to another brokerage off the top, before the agents share. */
  referral?: { name: string; rate: number };
  /** The buyer's deposit held in trust. It pays the commission first. */
  deposit?: bigint;
  agents: Agent[];
}

export interface AgentResult {
  name: string;
  /** This agent's part of the commission, before the split. */
  gross: bigint;
  office: bigint;
  fees: { name: string; amount: bigint }[];
  /** Sales tax the agent charges, less the tax on the fees. */
  tax: bigint;
  /** What the agent is paid. Below zero when the fees are more than the commission. */
  net: bigint;
  /** How each figure was reached, in order. */
  steps: string[];
}

export interface JournalLine {
  account: string;
  debit: bigint;
  credit: bigint;
}

export interface Settlement {
  commission: bigint;
  tax: bigint;
  referral: bigint;
  /** What the office earns: its side of the splits and the fees. */
  office: bigint;
  /** Net sales tax the office owes the government on this deal. */
  taxToRemit: bigint;
  fromTrust: bigint;
  /** Still owed by the client when the deposit does not cover the bill. */
  fromClient: bigint;
  /** The part of the deposit that is left for the client. */
  backToClient: bigint;
  agents: AgentResult[];
  steps: string[];
  journal: JournalLine[];
}

/** Works out who gets what from one closed deal, and the journal entry that records it. */
export function settle(deal: Deal): Settlement {
  check(deal);
  const steps: string[] = [];
  const commission = commissionOn(deal.price, deal.commission, steps);
  const tax = percentOf(commission, deal.tax);
  const referral = deal.referral ? percentOf(commission, deal.referral.rate) : 0n;
  if (deal.referral) {
    steps.push(
      `${deal.referral.name} gets ${percent(deal.referral.rate)} off the top: ${formatMoney(referral)}`,
    );
  }
  const shared = commission - referral;
  const parts = allocate(
    shared,
    deal.agents.map((a) => a.share),
  );
  const agents = deal.agents.map((a, i) => settleAgent(a, parts[i]!, shared, deal.tax));

  const bill = commission + tax;
  const deposit = deal.deposit ?? 0n;
  const fromTrust = deposit < bill ? deposit : bill;

  const journal = new Journal();
  journal.debit('Due from trust', fromTrust);
  journal.debit('Due from client', bill - fromTrust);
  journal.credit('Commission income', commission);
  journal.credit('Sales tax collected', tax);
  if (deal.referral) {
    const referralTax = percentOf(referral, deal.tax);
    journal.debit('Referral expense', referral);
    journal.debit('Sales tax paid', referralTax);
    journal.credit(`Payable to ${deal.referral.name}`, referral + referralTax);
  }
  deal.agents.forEach((agent, i) => {
    const r = agents[i]!;
    const earned = r.gross - r.office;
    const earnedTax = agent.chargesTax === false ? 0n : percentOf(earned, deal.tax);
    const fees = sum(r.fees.map((f) => f.amount));
    journal.debit('Agent commission expense', earned);
    journal.debit('Sales tax paid', earnedTax);
    journal.credit('Agent fee income', fees);
    journal.credit('Sales tax collected', earnedTax - r.tax);
    if (r.net >= 0n) journal.credit(`Payable to ${r.name}`, r.net);
    else journal.debit(`Due from ${r.name}`, -r.net);
  });
  const lines = journal.close();

  return {
    commission,
    tax,
    referral,
    office: sum(agents.map((a) => a.office + sum(a.fees.map((f) => f.amount)))),
    taxToRemit: sum(
      lines.filter((l) => l.account.startsWith('Sales tax')).map((l) => l.credit - l.debit),
    ),
    fromTrust,
    fromClient: bill - fromTrust,
    backToClient: deposit - fromTrust,
    agents,
    steps,
    journal: lines,
  };
}

function commissionOn(price: bigint, tiers: readonly Tier[], steps: string[]): bigint {
  // Bands are added up exactly and rounded once, so more bands never mean more rounding.
  let scaled = 0n;
  let from = 0n;
  for (const { upTo, rate } of tiers) {
    const to = upTo === undefined || upTo > price ? price : upTo;
    if (to > from) {
      scaled += (to - from) * BigInt(rate);
      const label = tiers.length === 1 ? '' : from === 0n ? 'the first ' : 'the next ';
      steps.push(`${percent(rate)} of ${label}${formatMoney(to - from)}`);
      from = to;
    }
  }
  const commission = (scaled * 2n + BigInt(WHOLE)) / BigInt(2 * WHOLE);
  steps.push(`Commission: ${formatMoney(commission)}`);
  return commission;
}

function settleAgent(agent: Agent, gross: bigint, shared: bigint, taxRate: number): AgentResult {
  const steps = [`Part of ${formatMoney(shared)}: ${formatMoney(gross)}`];
  // The agent's side is rounded and the office takes what is left, so no cent goes missing.
  let office = gross - percentOf(gross, agent.keeps);
  const line = `The office takes ${percent(WHOLE - agent.keeps)}: ${formatMoney(office)}`;
  if (agent.cap) {
    const room = agent.cap.limit > agent.cap.used ? agent.cap.limit - agent.cap.used : 0n;
    if (office > room) {
      steps.push(`${line}, but only ${formatMoney(room)} is left under the yearly cap`);
      office = room;
    } else steps.push(`${line}, within the yearly cap`);
  } else steps.push(line);

  const earned = gross - office;
  const fees = (agent.fees ?? []).map((fee) => {
    const amount = 'rate' in fee ? percentOf(earned, fee.rate) : fee.amount;
    steps.push(
      `${fee.name}${'rate' in fee ? ` at ${percent(fee.rate)}` : ''}: -${formatMoney(amount)}`,
    );
    return { name: fee.name, amount };
  });
  const taken = sum(fees.map((f) => f.amount));
  const charged = agent.chargesTax === false ? 0n : percentOf(earned, taxRate);
  const tax = charged - sum(fees.map((f) => percentOf(f.amount, taxRate)));
  steps.push(`Sales tax on the commission less tax on the fees: ${formatMoney(tax)}`);
  const net = earned - taken + tax;
  steps.push(
    net >= 0n
      ? `Paid to ${agent.name}: ${formatMoney(net)}`
      : `${agent.name} owes ${formatMoney(-net)}`,
  );
  return { name: agent.name, gross, office, fees, tax, net, steps };
}

/** Adds up amounts per account and side, and refuses to close unless both sides agree. */
class Journal {
  private readonly lines = new Map<string, JournalLine>();

  debit(account: string, cents: bigint): void {
    this.line(`${account}|debit`, account).debit += cents;
  }

  credit(account: string, cents: bigint): void {
    this.line(`${account}|credit`, account).credit += cents;
  }

  close(): JournalLine[] {
    const lines = [...this.lines.values()].filter((l) => l.debit !== 0n || l.credit !== 0n);
    const debit = sum(lines.map((l) => l.debit));
    const credit = sum(lines.map((l) => l.credit));
    if (debit !== credit) {
      throw new Error(
        `The journal is out by ${formatMoney(debit - credit)}. This is a bug in splitline.`,
      );
    }
    return lines.sort((a, b) => Number(b.debit > 0n) - Number(a.debit > 0n));
  }

  private line(key: string, account: string): JournalLine {
    const found = this.lines.get(key) ?? { account, debit: 0n, credit: 0n };
    this.lines.set(key, found);
    return found;
  }
}

function check(deal: Deal): void {
  const fail = (message: string): never => {
    throw new RangeError(message);
  };
  const rate = (value: number, name: string) => {
    if (!Number.isInteger(value) || value < 0 || value > WHOLE) {
      fail(`${name} must be a whole number of basis points from 0 to ${WHOLE}`);
    }
  };
  const money = (value: bigint, name: string) => {
    if (value < 0n) fail(`${name} cannot be below zero`);
  };
  if (deal.price <= 0n) fail('The price must be more than zero');
  money(deal.deposit ?? 0n, 'The deposit');
  rate(deal.tax, 'The tax');
  if (deal.referral) rate(deal.referral.rate, 'The referral');
  if (deal.commission.length === 0) fail('The deal needs a commission');
  let last = 0n;
  deal.commission.forEach((tier, i) => {
    rate(tier.rate, 'The commission');
    const isLast = i === deal.commission.length - 1;
    if (isLast !== (tier.upTo === undefined)) fail('Only the last commission band has no limit');
    if (tier.upTo !== undefined && tier.upTo <= last) fail('Commission bands must go up in price');
    last = tier.upTo ?? last;
  });
  if (deal.agents.length === 0) fail('The deal needs an agent');
  if (new Set(deal.agents.map((a) => a.name)).size !== deal.agents.length) {
    fail('Two agents have the same name');
  }
  for (const agent of deal.agents) {
    if (!Number.isInteger(agent.share) || agent.share < 1) {
      fail(`The share of ${agent.name} must be a whole number of at least 1`);
    }
    rate(agent.keeps, `The split of ${agent.name}`);
    if (agent.cap) {
      money(agent.cap.limit, `The cap of ${agent.name}`);
      money(agent.cap.used, `The cap used by ${agent.name}`);
    }
    for (const fee of agent.fees ?? []) {
      if ('rate' in fee) rate(fee.rate, fee.name);
      else money(fee.amount, fee.name);
    }
  }
}

const sum = (values: readonly bigint[]) => values.reduce((a, b) => a + b, 0n);
const percent = (rate: number) => `${rate / 100}%`;
