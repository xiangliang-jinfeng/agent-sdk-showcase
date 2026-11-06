-- Block layout: worlds reference a layout id + block count, tiles carry the block label and the square render.
-- Additive only (restricted DDL): legacy grid_cols/grid_rows/tile_size stay NOT NULL and are written as 0.
ALTER TABLE app.worlds ADD COLUMN layout text;
ALTER TABLE app.worlds ADD COLUMN total integer;
ALTER TABLE app.tiles ADD COLUMN label text;
ALTER TABLE app.tiles ADD COLUMN art text;
ALTER TABLE app.jobs ADD COLUMN art text;
