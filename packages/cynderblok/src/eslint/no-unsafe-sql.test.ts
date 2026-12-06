/* eslint-disable cynderblok/no-unsafe-sql -- the cases are the code the rule reports */
import { RuleTester } from '@typescript-eslint/rule-tester';
import { afterAll, describe, it } from 'vitest';
import { noUnsafeSql } from './no-unsafe-sql.ts';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

new RuleTester().run('no-unsafe-sql', noUnsafeSql, {
  valid: [
    'tx.execute(sql`select * from lead where id = ${id}`)',
    "sql.raw('now()')",
    'sql.raw(`now()`)',
    'sql`select * from ${sql.identifier(table)}`',
    'tx.select().from(lead).where(eq(lead.id, id))',
    'console.log(`selected ${n} rows`)',
    "log('found ' + n + ' leads')",
    "query('select * from lead')",
    'new Error(`Select a company from ${list}`)',
  ],
  invalid: [
    { code: 'sql.raw(text)', errors: [{ messageId: 'dynamicRaw' }] },
    {
      code: 'sql.raw(`select * from ${t}`)',
      errors: [{ messageId: 'dynamicRaw' }, { messageId: 'builtSql' }],
    },
    { code: "sql('select 1')", errors: [{ messageId: 'sqlAsFunction' }] },
    {
      code: 'tx.execute(`select * from lead where id = ${id}`)',
      errors: [{ messageId: 'builtSql' }],
    },
    {
      code: 'pool.query(`select * from lead where id = ${id}`)',
      errors: [{ messageId: 'builtSql' }],
    },
    {
      code: "pool.query('select * from lead where id = ' + id)",
      errors: [{ messageId: 'builtSql' }],
    },
    {
      code: 'pool.query(`SELECT * FROM lead WHERE id = ${id}`)',
      errors: [{ messageId: 'builtSql' }],
    },
    {
      code: "client.query('delete from lead where id = ' + id + ';')",
      errors: [{ messageId: 'builtSql' }],
    },
    {
      code: 'new Statement(`update lead set title = ${title}`)',
      errors: [{ messageId: 'builtSql' }],
    },
    {
      code: "sql`select set_config('app.tenant_id', ${other}, true)`",
      errors: [{ messageId: 'tenantSetting' }],
    },
    { code: "const key = 'app.reach'", errors: [{ messageId: 'tenantSetting' }] },
    { code: 'const key = `app.tenant_id`', errors: [{ messageId: 'tenantSetting' }] },
  ],
});
