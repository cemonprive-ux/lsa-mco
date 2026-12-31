// Simule D1 avec SQLite local (Node) : aucun accès à Cloudflare.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
export function makeDB() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  db.exec('ALTER TABLE consultations ADD COLUMN rubrique TEXT');   // colonne ajoutée en production
  const mk = (st, args) => ({
    first: async () => { const r = st.get(...args); return r === undefined ? null : { ...r }; },
    all: async () => ({ results: st.all(...args).map(r => ({ ...r })) }),
    run: async () => { const x = st.run(...args); return { success: true, meta: { changes: x.changes } }; },
    _run: () => st.run(...args),
  });
  return {
    prepare(sql) { const st = db.prepare(sql); return { bind: (...a) => mk(st, a), ...mk(st, []) }; },
    async batch(list) { for (const s of list) s._run(); return []; },
  };
}
