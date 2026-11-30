-- The order book heatmap's history: what rested in the book at each price,
-- a column every few seconds, in blocks. `res` is a column's width in ms (3000
-- or 60000); `data` the columns as tradoor_codec::heat packs them, deflated;
-- see bins/server/src/heatmap.rs.
CREATE TABLE heatmap_block (
    market TEXT NOT NULL,
    res    INTEGER NOT NULL,
    start  BIGINT NOT NULL,
    -- A row's height in price, so a block can be read without the market's settings.
    step   DOUBLE PRECISION NOT NULL,
    data   BYTEA NOT NULL,
    PRIMARY KEY (market, res, start)
);
CREATE INDEX heatmap_block_trim_idx ON heatmap_block (res, start);
