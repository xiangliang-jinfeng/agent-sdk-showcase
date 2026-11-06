// Local-only stand-in for the supabase-js query surface used by functions/handler.mjs.
// Mirrors db/migration.sql + db/migration-2-blocks.sql: unknown columns, NOT NULL and UNIQUE violations return PostgREST-style errors.
const SCHEMA = {
  worlds: {
    columns: ["id", "title", "grid_cols", "grid_rows", "mode", "lease_seconds", "tile_size", "archived", "created_at", "worker_seen_at", "layout", "total"],
    notNull: ["id", "title", "grid_cols", "grid_rows", "mode", "lease_seconds", "tile_size", "archived", "created_at"],
    unique: ["id"],
  },
  tiles: {
    columns: ["id", "world", "idx", "state", "visitor", "lease_until", "job", "image", "prompt", "nickname", "kind", "updated_at", "label", "art"],
    notNull: ["id", "world", "idx", "state", "updated_at"],
    unique: ["id"],
  },
  jobs: {
    columns: ["id", "world", "tile", "visitor", "request_key", "prompt", "nickname", "state", "stage", "error", "mode", "image", "claimed_by", "claimed_at", "created_at", "updated_at", "art"],
    notNull: ["id", "world", "tile", "visitor", "prompt", "nickname", "state", "stage", "mode", "created_at", "updated_at"],
    unique: ["id", "request_key"],
  },
};

const pgError = (code, message) => ({ code, message, details: null, hint: null });
const clone = (row) => ({ ...row });

class Builder {
  constructor(store, table) {
    this.store = store;
    this.table = table;
    this.schema = SCHEMA[table];
    this.op = null;
    this.columns = null;
    this.countMode = null;
    this.payload = null;
    this.filters = [];
    this.ordering = null;
    this.limitCount = null;
    this.rangeBounds = null;
    this.rowMode = null;
    this.failure = this.schema ? null : pgError("42P01", `relation "${table}" does not exist`);
  }

  select(columns = "*", options = {}) {
    if (this.op === null) this.op = "select";
    this.columns = columns;
    if (options.count) this.countMode = options.count;
    return this;
  }

  insert(payload) {
    this.op = "insert";
    this.payload = Array.isArray(payload) ? payload : [payload];
    return this;
  }

  update(patch) {
    this.op = "update";
    this.payload = patch;
    return this;
  }

  filter(column, test) {
    if (this.schema && !this.schema.columns.includes(column)) this.failure ??= pgError("42703", `column ${this.table}.${column} does not exist`);
    this.filters.push((row) => test(row[column]));
    return this;
  }

  eq(column, value) { return this.filter(column, (v) => v != null && v === value); }
  neq(column, value) { return this.filter(column, (v) => v != null && v !== value); }
  in(column, values) { return this.filter(column, (v) => v != null && values.includes(v)); }
  lt(column, value) { return this.filter(column, (v) => v != null && v < value); }
  lte(column, value) { return this.filter(column, (v) => v != null && v <= value); }
  gt(column, value) { return this.filter(column, (v) => v != null && v > value); }
  gte(column, value) { return this.filter(column, (v) => v != null && v >= value); }
  is(column, value) { return this.filter(column, (v) => (value === null ? v == null : v === value)); }

  order(column, { ascending = true } = {}) {
    if (this.schema && !this.schema.columns.includes(column)) this.failure ??= pgError("42703", `column ${this.table}.${column} does not exist`);
    this.ordering = { column, ascending };
    return this;
  }

  limit(n) { this.limitCount = n; return this; }
  range(from, to) { this.rangeBounds = [from, to]; return this; }
  maybeSingle() { this.rowMode = "maybe"; return this; }
  single() { this.rowMode = "single"; return this; }

  then(resolve, reject) {
    return Promise.resolve().then(() => this.execute()).then(resolve, reject);
  }

  project(rows) {
    if (!this.columns || this.columns.trim() === "*") return rows.map(clone);
    const wanted = this.columns.split(",").map((c) => c.trim()).filter(Boolean);
    const unknown = wanted.find((c) => !this.schema.columns.includes(c));
    if (unknown) throw pgError("42703", `column ${this.table}.${unknown} does not exist`);
    return rows.map((row) => Object.fromEntries(wanted.map((c) => [c, row[c] ?? null])));
  }

  shape(rows, count) {
    if (this.rowMode === "single") {
      if (rows.length !== 1) throw pgError("PGRST116", `JSON object requested, multiple (or no) rows returned: ${rows.length}`);
      return { data: rows[0], error: null, count };
    }
    if (this.rowMode === "maybe") {
      if (rows.length > 1) throw pgError("PGRST116", `JSON object requested, multiple (or no) rows returned: ${rows.length}`);
      return { data: rows[0] ?? null, error: null, count };
    }
    return { data: rows, error: null, count };
  }

  validate(row, { partial }) {
    for (const key of Object.keys(row)) {
      if (!this.schema.columns.includes(key)) throw pgError("PGRST204", `Could not find the '${key}' column of '${this.table}'`);
    }
    for (const column of this.schema.notNull) {
      if (partial ? (column in row && row[column] == null) : row[column] == null) throw pgError("23502", `null value in column "${column}" violates not-null constraint`);
    }
  }

  checkUnique(candidate, exclude) {
    for (const column of this.schema.unique) {
      const value = candidate[column];
      if (value == null) continue;
      if (this.store[this.table].some((other) => other !== exclude && other[column] === value)) {
        throw pgError("23505", `duplicate key value violates unique constraint "${this.table}_${column}_key"`);
      }
    }
  }

  execute() {
    try {
      if (this.failure) throw this.failure;
      const rows = this.store[this.table];
      const matches = rows.filter((row) => this.filters.every((f) => f(row)));
      if (this.op === "select") {
        let result = [...matches];
        if (this.ordering) {
          const { column, ascending } = this.ordering;
          result.sort((a, b) => (a[column] < b[column] ? -1 : a[column] > b[column] ? 1 : 0) * (ascending ? 1 : -1));
        }
        if (this.rangeBounds) result = result.slice(this.rangeBounds[0], this.rangeBounds[1] + 1);
        if (this.limitCount != null) result = result.slice(0, this.limitCount);
        return this.shape(this.project(result), this.countMode ? matches.length : null);
      }
      if (this.op === "insert") {
        const prepared = this.payload.map((row) => {
          this.validate(row, { partial: false });
          return clone(row);
        });
        for (let i = 0; i < prepared.length; i++) {
          this.checkUnique(prepared[i], null);
          for (let j = 0; j < i; j++) {
            for (const column of this.schema.unique) {
              if (prepared[i][column] != null && prepared[i][column] === prepared[j][column]) throw pgError("23505", "duplicate key value in insert batch");
            }
          }
        }
        rows.push(...prepared);
        if (this.columns === null) return { data: null, error: null, count: null };
        return this.shape(this.project(prepared), null);
      }
      if (this.op === "update") {
        this.validate(this.payload, { partial: true });
        for (const row of matches) this.checkUnique({ ...row, ...this.payload }, row);
        for (const row of matches) Object.assign(row, this.payload);
        if (this.columns === null) return { data: null, error: null, count: null };
        return this.shape(this.project(matches), null);
      }
      throw pgError("PGRST000", "no operation");
    } catch (error) {
      if (error && typeof error.code === "string") return { data: null, error, count: null };
      throw error;
    }
  }
}

export function createFakeSupabase() {
  const store = { worlds: [], tiles: [], jobs: [] };
  return {
    from: (table) => new Builder(store, table),
    store,
  };
}
