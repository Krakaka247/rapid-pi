const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

let pool = null;
let schemaPromise = null;

function getConnectionString() {
  return (
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.POSTGRES_URL_NON_POOLING ||
    process.env.SUPABASE_DB_URL ||
    ""
  ).trim();
}

function isDbConfigured() {
  return Boolean(getConnectionString());
}

function getPool() {
  const conn = getConnectionString();
  if (!conn) {
    const err = new Error("Database not configured. Set DATABASE_URL or POSTGRES_URL in environment.");
    err.status = 503;
    throw err;
  }
  if (!pool) {
    const isLocal = /localhost|127\.0\.0\.1/i.test(conn) && !/sslmode=require/i.test(conn);
    pool = new Pool({
      connectionString: conn,
      max: 5,
      idleTimeoutMillis: 15000,
      connectionTimeoutMillis: 8000,
      ssl: isLocal ? false : { rejectUnauthorized: false },
    });
  }
  return pool;
}

async function ensureSchema() {
  if (!isDbConfigured()) return false;
  if (!schemaPromise) {
    schemaPromise = (async () => {
      const sql = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
      await getPool().query(sql);
      return true;
    })().catch((err) => {
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}

async function query(text, params = []) {
  await ensureSchema();
  return getPool().query(text, params);
}

async function withTransaction(fn) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  isDbConfigured,
  getPool,
  ensureSchema,
  query,
  withTransaction,
};
