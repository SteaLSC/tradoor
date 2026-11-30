/**
 * The footprint's magnifier on the row under the pointer, in the heatmap's
 * lens style: the bar's time and the row's prices, a bar of who took the row,
 * and what was bought, sold and the balance. Loaded the first time a row is
 * hovered, so the chart's own startup carries none of it.
 */
import { digitsFor } from '../lib/alerts';
import { formatPrice, formatTurnover } from '../lib/format';
import { tl } from '../lib/i18n';
import { formatClock } from '../lib/timezone';

export interface FootprintCell {
  at: number;
  price: number;
  step: number;
  buy: number;
  sell: number;
  x: number;
  y: number;
}

export function FootprintLens(props: { cell: FootprintCell; box: HTMLDivElement; market: string }) {
  const c = () => props.cell;
  const digits = () => digitsFor(props.market, c().price);
  const delta = () => c().buy - c().sell;
  return (
    <div class="heat-lens fp-lens" style={{ left: `${Math.min(c().x + 16, props.box.clientWidth - 196)}px`, top: `${Math.max(4, Math.min(c().y + 12, props.box.clientHeight - 130))}px` }}>
      <div class="heat-lens-head">
        <b>{formatClock(c().at)}</b>
        <span class="dim">
          {formatPrice(c().price, digits())} – {formatPrice(c().price + c().step, digits())}
        </span>
      </div>
      <div class="fp-split">
        <i class="up" style={{ flex: c().buy }} />
        <i class="down" style={{ flex: c().sell }} />
      </div>
      <div class="heat-lens-foot">
        <span class="dim">{tl('Bought')}</span>
        <b class="up">{formatTurnover(c().buy)}</b>
        <span class="dim">{tl('Sold')}</span>
        <b class="down">{formatTurnover(c().sell)}</b>
        <span class="dim">{tl('Delta')}</span>
        <b classList={{ up: delta() > 0, down: delta() < 0 }}>
          {delta() >= 0 ? '+' : '-'}
          {formatTurnover(Math.abs(delta()))}
        </b>
      </div>
    </div>
  );
}
