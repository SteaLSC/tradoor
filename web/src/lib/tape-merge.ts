/**
 * A tape of one coin on several exchanges: every trade of the chosen markets as
 * it prints, the exchange that printed it beside it. The trades come from the
 * sockets a DOM or tape on each market uses (listenPrints), trades alone, no
 * order book, so another exchange costs one subscription; a socket already open
 * for a chart or DOM there is shared. The last few thousand are kept in a ring.
 * Loaded the first time a tape is set to merge exchanges.
 */
import { catalog, type Product } from './api';
import { coinOf } from './liquidation-venues';
import { parseMarket, VENUES, type Venue } from './markets';
import { listenPrints, type Group } from './orderflow';
import type { SocketState } from '../engine/streams';

/** Trades kept, across all the markets: a tape shows a few dozen rows. */
const CAP = 4_096;
/** A trade older than this on arrival was traded before the socket was: some exchanges replay their last on subscribing. */
const STALE_MS = 10_000;

/** Venues a tape can merge: those whose trades carry a size (Lighter's reader carries none). */
export const MERGE_VENUES: readonly Venue[] = VENUES.filter((v) => v !== 'index' && v !== 'lighter-perp');

export interface MergedGroup extends Group {
  venue: Venue;
}

/**
 * Where `market`'s coin trades on each venue: its busiest pair in any of the
 * dollars; a spot venue's spot pair, a perpetual venue's perpetual.
 */
export function coinMarkets(market: string, products: readonly Product[]): Map<Venue, string> {
  const out = new Map<Venue, string>();
  const ref = parseMarket(market);
  const own = products.find((p) => p.market === market);
  if (!ref || !own) return out;
  const coin = coinOf(own.base);
  for (const venue of MERGE_VENUES) {
    if (venue === ref.venue) {
      out.set(venue, market);
      continue;
    }
    // Its busiest pair in any dollar: Coinbase's BTC trades in USD, its USDT pair is thin.
    let pick: Product | undefined;
    for (const p of products) {
      if (p.venue !== venue || coinOf(p.base) !== coin || !/^(USDT|USDC|USD)$/.test(p.quote)) continue;
      if (!pick || (p.quoteVolume24h ?? 0) > (pick.quoteVolume24h ?? 0)) pick = p;
    }
    if (pick) out.set(venue, pick.market);
  }
  return out;
}

export class TapeMerge {
  /** Bumped by every trade, so a panel draws only when something printed. */
  version = 0;
  readonly states = new Map<string, SocketState>();
  private readonly time = new Float64Array(CAP);
  private readonly price = new Float64Array(CAP);
  private readonly qty = new Float64Array(CAP);
  private readonly buy = new Uint8Array(CAP);
  private readonly from = new Uint8Array(CAP);
  private count = 0;
  private readonly venues: Venue[] = [];
  private readonly offs: (() => void)[] = [];

  constructor(markets: readonly string[]) {
    for (const market of markets) {
      const venue = parseMarket(market)?.venue;
      if (!venue) continue;
      const index = this.venues.push(venue) - 1;
      this.states.set(market, 'connecting');
      this.offs.push(
        listenPrints(market, {
          print: (time, price, qty, buy) => {
            if (time < Date.now() - STALE_MS) return;
            const i = this.count % CAP;
            this.time[i] = time;
            this.price[i] = price;
            this.qty[i] = qty;
            this.buy[i] = buy ? 1 : 0;
            this.from[i] = index;
            this.count += 1;
            this.version += 1;
          },
          state: (state) => {
            this.states.set(market, state);
            this.version += 1;
          },
        }),
      );
    }
  }

  /** Newest first, up to `max` orders of at least `minUsd`: trades of one exchange at one time and side are one order. */
  groups(minUsd: number, max: number): MergedGroup[] {
    const out: MergedGroup[] = [];
    let open: MergedGroup | null = null;
    const stop = Math.max(0, this.count - CAP);
    for (let n = this.count - 1; n >= stop && out.length < max; n--) {
      const i = n % CAP;
      const time = this.time[i]!;
      const buy = this.buy[i] === 1;
      const venue = this.venues[this.from[i]!]!;
      const price = this.price[i]!;
      const qty = this.qty[i]!;
      if (open && open.time === time && open.buy === buy && open.venue === venue) {
        open.qty += qty;
        open.usd += qty * price;
        open.from = price;
        open.trades += 1;
        continue;
      }
      if (open && open.usd >= minUsd) out.push(open);
      open = { time, buy, venue, qty, usd: qty * price, from: price, to: price, trades: 1 };
    }
    if (open && open.usd >= minUsd && out.length < max) out.push(open);
    return out;
  }

  close(): void {
    for (const off of this.offs) off();
    this.offs.length = 0;
  }
}

/** The tape's markets: its own, and the coin's on each venue asked for that lists it. */
export async function mergeOf(market: string, venues: readonly string[]): Promise<TapeMerge> {
  const { products } = await catalog().catch(() => ({ products: [] as Product[] }));
  const found = coinMarkets(market, products);
  const own = parseMarket(market)?.venue;
  const markets = [market, ...venues.filter((v) => v !== own).flatMap((v) => found.get(v as Venue) ?? [])];
  return new TapeMerge(markets);
}
