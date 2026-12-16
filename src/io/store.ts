import { createRequire } from "node:module";

/**
 * Storage. Decisions go into `journal`, which is only ever added to. Everything the dashboard says
 * about trades, rules, trust and costs is worked out from it. `stories`, `marks` and `ticks` hold
 * high-volume readings; `notes` holds small working values such as the last email read.
 */
export type Row = Record<string, string | number | null>;
export interface Db { run(sql: string, args?: (string | number | null)[]): Promise<{ changes: number }>; all(sql: string, args?: (string | number | null)[]): Promise<Row[]> }

export async function openDb(url: string, token?: string): Promise<Db> {
  if (/^(libsql|https?|wss?):/.test(url)) {
    const { createClient } = await import("@libsql/client/web");
    const c = createClient({ url, authToken: token, intMode: "number" });
    return {
      run: async (sql, args = []) => ({ changes: (await c.execute({ sql, args })).rowsAffected }),
      // Reading twice is harmless, so a dropped connection is tried once more. Writes are left to the next minute.
      all: async (sql, args = []) => { const go = () => c.execute({ sql, args }); return (await go().catch(() => new Promise((r) => setTimeout(r, 300)).then(go))).rows.map((r) => ({ ...r })) as Row[]; },
    };
  }
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
  const d = new DatabaseSync(url === "memory" ? ":memory:" : url);
  const cache = new Map<string, ReturnType<typeof d.prepare>>();
  const p = (sql: string) => { let s = cache.get(sql); if (!s) cache.set(sql, (s = d.prepare(sql))); return s; };
  return {
    run: async (sql, args = []) => ({ changes: Number(p(sql).run(...args).changes) }),
    all: async (sql, args = []) => p(sql).all(...args).map((r) => ({ ...r })) as Row[],
  };
}

const SCHEMA = [
  `create table if not exists journal (seq integer primary key autoincrement, at integer not null, kind text not null, key text unique, data text not null)`,
  `create index if not exists journal_kind on journal(kind, at)`,
  `create table if not exists stories (id text primary key, seen integer not null, published integer not null, source text not null, publisher text not null, grade text not null, title text not null, url text not null, body text not null default '', ticker text, event text, state text not null, score real, detail text not null default '{}')`,
  `create index if not exists stories_state on stories(state, published)`,
  `create index if not exists stories_ticker on stories(ticker, published)`,
  `create index if not exists stories_seen on stories(seen)`,
  `create table if not exists marks (at integer primary key, equity real not null, cash real not null, spy real)`,
  `create table if not exists ticks (at integer primary key, took integer not null, ok integer not null, detail text not null)`,
  `create table if not exists notes (key text primary key, at integer not null, value text not null)`,
];

export interface Entry<T = any> { seq: number; at: number; kind: string; key: string | null; data: T }
export type StoryState = "new" | "waiting" | "bought" | "near_miss" | "set_aside";
export interface Story {
  id: string; seen: number; published: number; source: string; publisher: string; grade: "primary" | "newswire" | "secondary";
  title: string; url: string; body: string; ticker: string | null; event: string | null; state: StoryState; score: number | null; detail: any;
}

export class Store {
  private constructor(readonly db: Db) {}
  static async open(url: string, token?: string) {
    const s = new Store(await openDb(url, token));
    for (const q of SCHEMA) await s.db.run(q);
    return s;
  }

  /** Adds an entry. With a key, the same entry can be offered twice and is recorded once. */
  async add(kind: string, data: unknown, at: number, key: string | null = null): Promise<boolean> {
    return (await this.db.run(`insert into journal(at, kind, key, data) values(?,?,?,?) on conflict(key) do nothing`, [at, kind, key, JSON.stringify(data)])).changes > 0;
  }
  async entries(kinds?: string[]): Promise<Entry[]> {
    const rows = kinds
      ? await this.db.all(`select * from journal where kind in (${kinds.map(() => "?").join(",")}) order by seq`, kinds)
      : await this.db.all(`select * from journal order by seq`);
    return rows.map((r) => ({ ...r, data: JSON.parse(r.data as string) })) as unknown as Entry[];
  }
  async has(key: string) { return (await this.db.all(`select 1 as x from journal where key = ?`, [key])).length > 0; }

  async addStory(s: Omit<Story, "state" | "score" | "detail" | "event">): Promise<boolean> {
    return (await this.db.run(
      `insert into stories(id,seen,published,source,publisher,grade,title,url,body,ticker,state) values(?,?,?,?,?,?,?,?,?,?,'new') on conflict(id) do nothing`,
      [s.id, s.seen, s.published, s.source, s.publisher, s.grade, s.title, s.url, s.body, s.ticker])).changes > 0;
  }
  async saveStory(s: Story) {
    await this.db.run(`update stories set ticker=?, event=?, state=?, score=?, detail=?, body=? where id=?`, [s.ticker, s.event, s.state, s.score, JSON.stringify(s.detail), s.body, s.id]);
  }
  async stories(where: string, args: (string | number | null)[] = []): Promise<Story[]> {
    return (await this.db.all(`select * from stories where ${where}`, args)).map((r) => ({ ...r, detail: JSON.parse(r.detail as string) })) as unknown as Story[];
  }

  async note<T>(key: string): Promise<{ at: number; value: T } | null> {
    const r = (await this.db.all(`select at, value from notes where key=?`, [key]))[0];
    return r ? { at: r.at as number, value: JSON.parse(r.value as string) } : null;
  }
  async setNote(key: string, value: unknown, at: number) {
    await this.db.run(`insert into notes(key,at,value) values(?,?,?) on conflict(key) do update set at=excluded.at, value=excluded.value`, [key, at, JSON.stringify(value)]);
  }
  /** One run at a time. A run that dies frees the lock after `ttl`. */
  async lock(name: string, at: number, ttl: number): Promise<boolean> {
    const r = await this.db.run(`insert into notes(key,at,value) values(?,?,'"held"') on conflict(key) do update set at=excluded.at where notes.at < ?`, [`lock:${name}`, at, at - ttl]);
    return r.changes > 0;
  }
  async unlock(name: string) { await this.db.run(`update notes set at=0 where key=?`, [`lock:${name}`]); }

  async mark(at: number, equity: number, cash: number, spy: number | null) {
    await this.db.run(`insert into marks(at,equity,cash,spy) values(?,?,?,?) on conflict(at) do nothing`, [at, equity, cash, spy]);
  }
  async marks() { return (await this.db.all(`select * from marks order by at`)) as unknown as { at: number; equity: number; cash: number; spy: number | null }[]; }
}
