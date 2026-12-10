#!/usr/bin/env node
/**
 * Migra imagens Base64 salvas na coluna `menu.imagem` para o Vercel Blob (@vercel/blob).
 * Uso:
 *   node scripts/migrar-imagens-blob.js --dry-run
 *   node scripts/migrar-imagens-blob.js --limit=15
 * Requer DATABASE_URL/POSTGRES_URL (para Supabase/Postgres) e BLOB_READ_WRITE_TOKEN no ambiente/.env.local.
 */
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

const rootDir = path.join(__dirname, '..');
for (const envFile of ['.env.local', '.env']) {
  const fullPath = path.join(rootDir, envFile);
  if (fs.existsSync(fullPath)) {
    dotenv.config({ path: fullPath, override: false });
  }
}

const { migrarLoteImagensMenuParaBlob, getBase64MenuImageStats } = require('../utils/blobMenu');

function parseArgs(argv) {
  const args = { dryRun: false, limit: 10, incluirExternas: false, modo: 'base64' };
  for (const arg of argv) {
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--externas') { args.incluirExternas = true; args.modo = 'externas'; }
    else if (arg === '--todas') { args.incluirExternas = true; args.modo = 'todas'; }
    else if (arg.startsWith('--limit=')) {
      const n = parseInt(arg.slice('--limit='.length), 10);
      if (!isNaN(n) && n > 0) args.limit = Math.min(25, n);
    }
  }
  return args;
}

function buildPgQuery(pool) {
  return async (sql, params = []) => {
    let idx = 0;
    const pgSql = sql.replace(/\?/g, () => `$${++idx}`);
    return pool.query(pgSql, params);
  };
}

async function run() {
  const opts = parseArgs(process.argv.slice(2));
  const dbUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL;

  let queryFn;
  let closeDb = async () => {};

  if (dbUrl) {
    const { Pool } = require('pg');
    const pool = new Pool({
      connectionString: dbUrl,
      ssl: { rejectUnauthorized: false }
    });
    queryFn = buildPgQuery(pool);
    closeDb = () => pool.end();
  } else {
    const dbPath = path.join(rootDir, 'garconnexpress.db');
    try {
      const BetterSqlite3 = require('better-sqlite3');
      const bdb = new BetterSqlite3(dbPath);
      queryFn = async (sql, params = []) => {
        if (sql.trim().toUpperCase().startsWith('SELECT')) {
          return { rows: bdb.prepare(sql).all(...params) };
        }
        const info = bdb.prepare(sql).run(...params);
        return { rows: [], changes: info.changes };
      };
      closeDb = async () => bdb.close();
    } catch (_) {
      const sqlite3 = require('sqlite3').verbose();
      const sqlite = new sqlite3.Database(dbPath);
      queryFn = (sql, params = []) => new Promise((resolve, reject) => {
        if (sql.trim().toUpperCase().startsWith('SELECT')) {
          sqlite.all(sql, params, (err, rows) => err ? reject(err) : resolve({ rows }));
        } else {
          sqlite.run(sql, params, function (err) {
            if (err) reject(err);
            else resolve({ rows: [], changes: this.changes });
          });
        }
      });
      closeDb = () => new Promise((resolve) => sqlite.close(() => resolve()));
    }
  }

  try {
    const inicial = await getBase64MenuImageStats(queryFn);
    const totalAlvo = opts.modo === 'externas'
      ? inicial.pendentesExternas
      : (opts.modo === 'todas' ? inicial.pendentesTotal : inicial.pendentesBase64);
    console.log(`📊 Imagens encontradas -> Base64: ${inicial.pendentesBase64} (~${(inicial.bytesEstimados / 1024 / 1024).toFixed(2)} MB) | Externas (ex. postimg): ${inicial.pendentesExternas}`);
    if (totalAlvo === 0) {
      console.log('✅ Nenhuma imagem pendente para migrar.');
      return;
    }
    if (!opts.dryRun && !process.env.BLOB_READ_WRITE_TOKEN) {
      console.error('❌ BLOB_READ_WRITE_TOKEN ausente. Rode `npx vercel env pull .env.local` ou defina a variável antes de migrar.');
      process.exitCode = 1;
      return;
    }

    let afterId = 0;
    let totalMigrados = 0;
    let totalBytes = 0;
    let totalErros = 0;

    while (true) {
      const res = await migrarLoteImagensMenuParaBlob({
        queryFn,
        limit: opts.limit,
        afterId,
        incluirExternas: opts.incluirExternas,
        modo: opts.modo,
        dryRun: opts.dryRun,
        onProgress: (item) => {
          console.log(`  ✔ #${item.id} (${item.nome}) -> ${item.url} [${(item.bytes / 1024).toFixed(1)} KB]`);
        }
      });

      totalMigrados += res.migrados;
      totalBytes += res.bytesLiberados;
      totalErros += res.erros.length;

      if (res.erros.length > 0) {
        for (const e of res.erros) {
          console.warn(`  ⚠️ #${e.id} (${e.nome}): ${e.error}`);
        }
      }

      if (res.verificados === 0 || res.lastId <= afterId) break;
      afterId = res.lastId;
      if (!opts.dryRun && res.restantes === 0) break;
    }

    console.log(`\n${opts.dryRun ? '🧪 [DRY-RUN]' : '🎉'} Concluído: ${totalMigrados} migradas, ${(totalBytes / 1024 / 1024).toFixed(2)} MB liberados, ${totalErros} erro(s).`);
  } finally {
    await closeDb();
  }
}

run().catch((err) => {
  console.error('❌ Erro fatal na migração:', err.message);
  process.exit(1);
});
