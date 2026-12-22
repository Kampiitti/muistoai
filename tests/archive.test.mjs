import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync as read } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
const schema = read('supabase/schema.sql', 'utf8').split('create extension')[0] + 'commit;'
const roles = 'create role anon;create role authenticated;create role service_role bypassrls;'
const db = new PGlite()
const q = async (sql, bind = []) => (await db.query(sql, bind)).rows
const value = async (...a) => Object.values((await q(...a))[0])[0]
const donate = (key = 'a', body = 'Remember this', ai = false) =>
  value('select donate($1,$2,null,1987,$3,true)', [key.repeat(64), body, ai])
let id, pub
test('fresh install and repeat', async () => {
  await db.exec(roles + schema + schema)
})
test('anonymous cannot execute donation or read internal fields', async () => {
  await q('set role anon')
  await assert.rejects(donate(), /permission denied/)
  await assert.rejects(q('select id from memories'), /permission denied/)
  await assert.rejects(q('select * from contact_messages'), /permission denied/)
  await q('reset role')
})
test('service can donate, retry, refuse changes and record optional consent', async () => {
  await q('set role service_role')
  assert.equal(await donate(), 'created')
  assert.equal(await donate(), 'duplicate')
  assert.equal(await donate('a', 'Different memory'), 'conflict')
  assert.equal(await donate('a', undefined, true), 'conflict')
  assert.equal(await value('select count(*)::int from receipts'), 1)
  const m = (await q('select * from memories'))[0]
  assert.equal(m.consent_ai_export, false)
  id = m.id
  pub = m.public_id
  await assert.rejects(q("update memories set state='published'"), /permission denied/)
  await q('reset role')
})
test('forced audit failure rolls back submission and approval', async () => {
  await db.exec('alter table moderation_events add constraint forced check(false) not valid')
  await assert.rejects(donate('b'), /forced/)
  await assert.rejects(value("select moderate($1,1,'approve','owner')", [id]), /forced/)
  assert.equal(await value('select count(*)::int from memories'), 1)
  assert.equal(await value('select state from memories'), 'pending')
  await db.exec('alter table moderation_events drop constraint forced')
})
const moderate = (v, a) => value("select moderate($1,$2,$3,'editor')", [id, v, a])
async function visible(n) {
  await q('set role anon')
  assert.equal(
    (await q('select public_id,body,pen_name,remembered_year,published_at from memories')).length,
    n,
  )
  await q('reset role')
}
test('visibility, hide, restore, stale version, duplicate report', async () => {
  await visible(0)
  assert.equal(await moderate(1, 'approve'), true)
  await visible(1)
  for (let i = 0; i < 2; i++) assert.equal(await value("select file_report($1,'privacy')", [pub]), true)
  assert.equal(await value('select count(*)::int from reports'), 1)
  assert.equal(await moderate(2, 'hide'), true)
  await visible(0)
  assert.equal(await moderate(3, 'restore'), true)
  assert.equal(await moderate(2, 'hide'), false)
})
test('withdrawal proves ownership, erases content, survives stale moderation', async () => {
  const erase = (k) => value("select erase_memory($1,$2,'donor')", [id, k.repeat(64)])
  assert.equal(await erase('c'), false)
  await visible(1)
  assert.equal(await erase('a'), true)
  await visible(0)
  assert.equal(await erase('a'), true)
  assert.equal(await value('select body from memories'), null)
  assert.equal(await moderate(5, 'approve'), false)
  assert.equal(await donate(), 'conflict')
  assert.equal(await value('select count(*)::int from reports'), 0)
})
test('purge retains minimal history', async () => {
  await q("update memories set purge_at=now()-interval '1 second'")
  assert.equal(await value('select purge_expired()'), 1)
  assert.equal(await value('select count(*)::int from receipts'), 0)
  assert.equal(
    await value(
      "select count(*)::int from moderation_events where event='withdrawn' and memory_id is null",
    ),
    1,
  )
})
test('simulated v2 upgrade preserves legacy receipt and changes foreign keys', async () => {
  await donate('d')
  await db.exec(
    `alter table memories drop column consent_ai_export,drop column submission_key;
 alter table moderation_events drop column actor,drop column public_id;
 alter table reports drop column public_id;
 alter table reports drop constraint reports_memory_id_fkey,alter column memory_id set not null,add foreign key(memory_id) references memories on delete cascade;` +
      schema,
  )
  assert.equal(await value('select count(*)::int from receipts'), 1)
  assert.equal(
    await value("select confdeltype from pg_constraint where conname='reports_memory_id_fkey'"),
    'n',
  )
})
test('rate limits, service inbox access and consent refusal', async () => {
  await q('set role service_role')
  assert.equal(await value("select consume_limit('test',1)"), true)
  assert.equal(await value("select consume_limit('test',1)"), false)
  await q("insert into contact_messages(name,email,body) values(null,'hello@example.org','Private')")
  await q('update contact_messages set read=true')
  await assert.rejects(
    value("select donate($1,'hello there',null,null,false,false)", ['f'.repeat(64)]),
    /invalid donation/,
  )
  await q('reset role')
})
test('restored withdrawn memory is suppressed by independent ID', async () => {
  const restored = await value('select id from memories limit 1')
  await q("update memories set state='published' where id=$1", [restored])
  await visible(1)
  await value("select erase_memory($1,null,'recovery')", [restored])
  await visible(0)
  assert.equal(await value('select body from memories limit 1'), null)
  await db.close()
})
test('backup role can see private rows and has no write privileges', async () => {
  const isolated = new PGlite()
  try {
    const role = read('ops/backup-role.sql', 'utf8')
    await isolated.exec(roles + schema + role + role)
    await isolated.exec(
      "select donate(repeat('e',64),'Private entry',null,null,false,true); set role muisto_backup; set row_security=off;",
    )
    assert.equal((await isolated.query('select count(*)::int as n from memories')).rows[0].n, 1)
    await assert.rejects(isolated.exec("update memories set state='published'"), /permission denied/)
    await assert.rejects(isolated.exec('select purge_expired()'), /permission denied/)
  } finally {
    await isolated.close()
  }
})
