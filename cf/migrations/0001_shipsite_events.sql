-- shipsite_events：站点事件记录（POST /api/_site/events 写入；Studio 数据视图 / QA 读取）。
-- 应用：生产 npx wrangler d1 migrations apply DB --remote；
-- 预览 / 本地 dev 同目录迁移自动生效（wrangler dev 用 .wrangler/state 本地库）。
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT,
  path TEXT,
  props TEXT,
  occurred_at TEXT,
  sid TEXT
);
CREATE INDEX IF NOT EXISTS shipsite_events_occurred_idx ON shipsite_events (occurred_at);
