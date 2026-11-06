CREATE TABLE app.worlds (
  id text PRIMARY KEY,
  title text NOT NULL,
  grid_cols integer NOT NULL,
  grid_rows integer NOT NULL,
  mode text NOT NULL,
  lease_seconds integer NOT NULL,
  tile_size integer NOT NULL,
  archived boolean NOT NULL,
  created_at bigint NOT NULL,
  worker_seen_at bigint
);

CREATE TABLE app.tiles (
  id text PRIMARY KEY,
  world text NOT NULL,
  idx integer NOT NULL,
  state text NOT NULL,
  visitor text,
  lease_until bigint,
  job text,
  image text,
  prompt text,
  nickname text,
  kind text,
  updated_at bigint NOT NULL
);

CREATE INDEX tiles_world_idx ON app.tiles (world, idx);

CREATE TABLE app.jobs (
  id text PRIMARY KEY,
  world text NOT NULL,
  tile integer NOT NULL,
  visitor text NOT NULL,
  request_key text UNIQUE,
  prompt text NOT NULL,
  nickname text NOT NULL,
  state text NOT NULL,
  stage text NOT NULL,
  error text,
  mode text NOT NULL,
  image text,
  claimed_by text,
  claimed_at bigint,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);

CREATE INDEX jobs_state_created_idx ON app.jobs (state, created_at);

CREATE INDEX jobs_visitor_created_idx ON app.jobs (visitor, created_at);
