/**
 * A chart's seconds, built from the market's trades as they stream. No exchange
 * keeps one-second bars for long — Binance spot alone serves them back, and its
 * markets read them like any other length (history.ts) — so here they start
 * when a seconds chart first opens on the market, and are kept while any chart
 * reads them and a quarter of an hour after: a 1s chart switched to 5s, or to
 * 1m and back, keeps what it built. The trades are read and folded in a worker
 * of their own (seconds-worker), started with the first seconds chart, so the
 * engine worker carries only this.
 */
import type { CandleSeries, Cols } from './history';
import type { SecondBar, SecondsIn, SecondsOut } from './seconds-worker';
import type { SocketState, StreamListener } from './streams';

/** Seconds held per market: two hours. Room for twice as many, then the newest half moves down. */
const KEEP = 7_200;
const KEYS = ['time', 'open', 'high', 'low', 'close', 'volume', 'buy'] as const;

const registry = new Map<string, TradeSeries>();
let worker: Worker | null = null;

function send(m: SecondsIn): void {
  if (!worker) {
    worker = new Worker(new URL('./seconds-worker.ts', import.meta.url), { type: 'module', name: 'tradoor-seconds' });
    worker.onmessage = (e: MessageEvent<SecondsOut>) => registry.get(e.data.market)?.hear(e.data);
  }
  worker.postMessage(m);
}

const view = (store: Cols, from: number, to: number): Cols => Object.fromEntries(KEYS.map((k) => [k, store[k].subarray(from, to)])) as unknown as Cols;

export class TradeSeries implements CandleSeries {
  readonly exhausted = true;
  readonly interval = '1s';
  readonly source = 'trades';
  /** Backing arrays the columns are views of, so a second closing copies nothing. */
  private readonly store = Object.fromEntries(KEYS.map((k) => [k, new Float64Array(2 * KEEP)])) as unknown as Cols;
  private held = 0;
  cols = view(this.store, 0, 0);
  private bar: SecondBar | null = null;
  /** Counts the updates, standing in for a trade id: the newest kline always wins. */
  private seq = 0;
  private state: SocketState = 'connecting';
  private readonly changed = new Set<() => void>();
  private readonly lives = new Set<StreamListener>();
  private evict: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly market: string) {
    send({ t: 'open', market });
  }

  private hold<T>(set: Set<T>, item: T): () => void {
    clearTimeout(this.evict);
    set.add(item);
    return () => {
      set.delete(item);
      // Nobody reading: the trades stop a quarter of an hour on, unless a chart comes back.
      if (this.changed.size + this.lives.size === 0) {
        this.evict = setTimeout(() => {
          registry.delete(this.market);
          send({ t: 'close', market: this.market });
        }, 900_000);
      }
    };
  }

  subscribe(listener: () => void): () => void {
    return this.hold(this.changed, listener);
  }

  /** The forming second as a kline, each time trades move it, and the socket's state. */
  listen(listener: StreamListener): () => void {
    listener.state(this.state, false);
    if (this.bar) this.tell(listener, this.bar, false);
    return this.hold(this.lives, listener);
  }

  async ensure(): Promise<void> {}

  async older(): Promise<boolean> {
    return false;
  }

  async refreshTail(): Promise<void> {}

  private tell(l: StreamListener, b: SecondBar, closed: boolean): void {
    l.message({ kind: 'kline', openTime: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5], buy: b[6], lastTradeId: this.seq, closed });
  }

  hear(m: SecondsOut): void {
    if (m.t === 'state') {
      this.state = m.state;
      for (const l of this.lives) l.state(m.state, false);
      return;
    }
    const b = m.bar;
    this.seq += 1;
    this.bar = m.closed ? null : b;
    for (const l of this.lives) this.tell(l, b, m.closed);
    if (!m.closed) return;
    // Full: the newest KEEP move down. A view handed out before then reads them too, all older than any bar now forming.
    if (this.held === 2 * KEEP) {
      for (const k of KEYS) this.store[k].copyWithin(0, KEEP);
      this.held = KEEP;
    }
    KEYS.forEach((k, i) => (this.store[k][this.held] = b[i]!));
    this.held += 1;
    this.cols = view(this.store, Math.max(0, this.held - KEEP), this.held);
    for (const l of [...this.changed]) l();
  }
}

/** The market's seconds, shared by every chart on it. */
export function openTrades(market: string): TradeSeries {
  let series = registry.get(market);
  if (!series) registry.set(market, (series = new TradeSeries(market)));
  return series;
}

// Bundled as a file of its own (worker.ts), which keeps no exports: the engine finds it here.
(self as unknown as { tradoorSeconds: typeof openTrades }).tradoorSeconds = openTrades;
