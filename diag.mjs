import postgres from 'postgres';
const sql = postgres(process.env.DATABASE_URL, {
  prepare: false, max: 1, ssl: 'require', connect_timeout: 15,
});
for (let i = 0; i < 5; i++) {
  const t = performance.now();
  await sql`select 1`;
  console.log('select 1:', Math.round(performance.now() - t), 'ms');
}
const t2 = performance.now();
await sql`select count(*) from expenses`;
console.log('count expenses:', Math.round(performance.now() - t2), 'ms');
await sql.end();