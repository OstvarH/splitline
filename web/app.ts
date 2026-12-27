import { formatMoney } from '../src/money.ts';
import { type Settlement, settle } from '../src/settle.ts';

const el = <T extends Element = HTMLElement>(id: string) =>
  document.getElementById(id) as unknown as T;
const value = (id: string) => Number(el<HTMLInputElement>(id).value);
const cents = (dollars: number) => BigInt(dollars) * 100n;
const show = (id: string, text: string) => {
  el(`o-${id}`).textContent = text;
};
const percent = (rate: number) => `${rate / 100}%`;

function read(): Settlement {
  const referral = value('ref');
  const fees = el<HTMLInputElement>('fees').checked ? [{ name: 'Desk fee', amount: 25_000n }] : [];
  show('price', value('price').toLocaleString('en'));
  show('rate', percent(value('rate')));
  show('ref', percent(referral));
  show('share', `${value('share')}%`);
  show('ava', percent(value('ava')));
  show('ben', percent(value('ben')));
  show('room', value('room').toLocaleString('en'));
  return settle({
    price: cents(value('price')),
    commission: [{ rate: value('rate') }],
    tax: 1300,
    deposit: cents(50_000),
    ...(referral > 0 && { referral: { name: 'Harbour Realty', rate: referral } }),
    agents: [
      {
        name: 'Ava',
        share: value('share'),
        keeps: value('ava'),
        cap: { limit: cents(value('room')), used: 0n },
        fees,
      },
      { name: 'Ben', share: 100 - value('share'), keeps: value('ben'), fees },
    ],
  });
}

const COLOURS = { Ava: '#d9822b', Ben: '#2f7fa8', Office: '#5b2a73', Referral: '#8a8f3c' };
const H = 430;
const BAR = 16;

/** Draws the money as bands whose height is the amount: commission, then agents, then owners. */
function flow(s: Settlement, W: number): string {
  const [ava, ben] = [s.agents[0]!, s.agents[1]!];
  const own = (a: typeof ava) => a.gross - a.office - a.fees.reduce((t, f) => t + f.amount, 0n);
  const scale = (H - 130) / Number(s.commission);
  const h = (c: bigint) => Math.max(0, Number(c) * scale);
  const columns = [0, W * 0.4, W - BAR];
  const out: string[] = [];

  const node = (
    column: number,
    y: number,
    amount: bigint,
    colour: string,
    name: string,
    label = amount,
  ) => {
    if (amount <= 0n) return;
    const x = columns[column]!;
    const last = column === 2;
    const tx = last ? x - 10 : x + BAR + 10;
    const middle = y + Math.max(h(amount), 2) / 2;
    out.push(
      `<rect x="${x}" y="${y}" width="${BAR}" height="${Math.max(h(amount), 2)}" fill="${colour}"/>`,
      `<text x="${tx}" y="${middle - 3}" text-anchor="${last ? 'end' : 'start'}">${name}</text>`,
      `<text class="money" x="${tx}" y="${middle + 17}" text-anchor="${last ? 'end' : 'start'}">${formatMoney(label)}</text>`,
    );
  };
  const band = (
    from: number,
    y1: number,
    to: number,
    y2: number,
    amount: bigint,
    colour: string,
  ) => {
    if (amount <= 0n) return;
    const x1 = columns[from]! + BAR;
    const x2 = columns[to]!;
    const mid = (x1 + x2) / 2;
    const t = h(amount);
    out.unshift(
      `<path class="band" fill="${colour}" d="M${x1} ${y1}C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}V${y2 + t}C${mid} ${y2 + t} ${mid} ${y1 + t} ${x1} ${y1 + t}Z"><title>${formatMoney(amount)}</title></path>`,
    );
  };

  // Agents who owe more in fees than they earned have no band of their own to draw.
  const mine = { ava: max0(own(ava)), ben: max0(own(ben)) };
  const office = { ava: ava.gross - mine.ava, ben: ben.gross - mine.ben };
  const GAP = 45;
  const yAva = 0;
  const yBen = h(ava.gross) + GAP;
  const yRef = yBen + h(ben.gross) + GAP;
  const oAva = 0;
  const oOffice = h(mine.ava) + GAP;
  const oBen = oOffice + h(office.ava + office.ben) + GAP;
  const top = GAP;

  band(0, top, 1, yAva, ava.gross, COLOURS.Ava);
  band(0, top + h(ava.gross), 1, yBen, ben.gross, COLOURS.Ben);
  band(0, top + h(ava.gross + ben.gross), 1, yRef, s.referral, COLOURS.Referral);
  band(1, yAva, 2, oAva, mine.ava, COLOURS.Ava);
  band(1, yAva + h(mine.ava), 2, oOffice, office.ava, COLOURS.Office);
  band(1, yBen, 2, oOffice + h(office.ava), office.ben, COLOURS.Office);
  band(1, yBen + h(office.ben), 2, oBen, mine.ben, COLOURS.Ben);
  node(0, top, s.commission, '#2a1a33', 'Commission');
  node(1, yAva, ava.gross, COLOURS.Ava, "Ava's part");
  node(1, yBen, ben.gross, COLOURS.Ben, "Ben's part");
  node(1, yRef, s.referral, COLOURS.Referral, 'Referral');
  node(2, oAva, mine.ava, COLOURS.Ava, 'Ava keeps');
  node(2, oOffice, office.ava + office.ben, COLOURS.Office, 'Office', s.office);
  node(2, oBen, mine.ben, COLOURS.Ben, 'Ben keeps');
  return `<title id="flow-title">Of ${formatMoney(s.commission)}, Ava keeps ${formatMoney(own(ava))}, Ben ${formatMoney(own(ben))}, the office ${formatMoney(s.office)} and the referral takes ${formatMoney(s.referral)}</title>${out.join('')}`;
}

const max0 = (n: bigint) => (n > 0n ? n : 0n);

function section(title: string, colour: string, steps: string[]): string {
  return `<section class="who" style="--c:${colour}"><h2>${title}</h2><ol>${steps.map((x) => `<li>${x}</li>`).join('')}</ol></section>`;
}

function draw(): void {
  const s = read();
  const svg = el<SVGSVGElement>('flow');
  // A narrow screen gets a narrower drawing, which keeps the text readable.
  const width = svg.clientWidth < 520 ? 540 : 840;
  svg.setAttribute('viewBox', `0 0 ${width} ${H}`);
  svg.innerHTML = flow(s, width);
  el('steps').innerHTML =
    section('The deal', '#2a1a33', [
      ...s.steps,
      `From the deposit in trust: ${formatMoney(s.fromTrust)}`,
      s.fromClient > 0n
        ? `Still owed by the client: ${formatMoney(s.fromClient)}`
        : `Deposit left for the client: ${formatMoney(s.backToClient)}`,
    ]) +
    section('Ava', COLOURS.Ava, s.agents[0]!.steps) +
    section('Ben', COLOURS.Ben, s.agents[1]!.steps);
  const cell = (c: bigint) => (c === 0n ? '' : formatMoney(c));
  el('lines').innerHTML = s.journal
    .map((l) => `<tr><td>${l.account}</td><td>${cell(l.debit)}</td><td>${cell(l.credit)}</td></tr>`)
    .join('');
  const total = (side: 'debit' | 'credit') =>
    formatMoney(s.journal.reduce((t, l) => t + l[side], 0n));
  el('totals').innerHTML =
    `<tr><td>Total</td><td>${total('debit')}</td><td>${total('credit')}</td></tr>`;
}

el('deal').addEventListener('input', draw);
el('deal').addEventListener('submit', (e) => e.preventDefault());
addEventListener('resize', draw);
draw();
