import { describe, expect, it } from 'vitest';
import { loadOwnerUrl } from '../ops/index.ts';
import { loadDatabaseUrl } from './index.ts';

const dev = { DB_PORT: '3270', WORKTREE: 'Alpha', POSTGRES_PASSWORD: 'p@ss/word' };

describe('loadDatabaseUrl and loadOwnerUrl', () => {
  it('build the worktree database URLs in dev, with the app role named for the app', () => {
    expect([loadDatabaseUrl(dev, 'sales-crm'), loadOwnerUrl(dev, 'sales-crm')]).toEqual([
      'postgres://sales_crm:sales_crm@localhost:3270/sales_crm_alpha',
      'postgres://postgres:p%40ss%2Fword@localhost:3270/sales_crm_alpha',
    ]);
  });

  it('use each URL that is set', () => {
    const env = { ...dev, DATABASE_URL: 'postgres://app@db/x' };
    expect([loadDatabaseUrl(env, 'sales-crm'), loadOwnerUrl(env, 'sales-crm')]).toEqual([
      'postgres://app@db/x',
      'postgres://postgres:p%40ss%2Fword@localhost:3270/sales_crm_alpha',
    ]);
  });

  it('refuse to fall back to dev URLs in production', () => {
    const env = { ...dev, NODE_ENV: 'production' };
    expect(() => loadDatabaseUrl(env, 'sales-crm')).toThrow(/DATABASE_URL must be set/);
    expect(() => loadOwnerUrl(env, 'sales-crm')).toThrow(/DATABASE_OWNER_URL must be set/);
  });

  it('name what is missing in dev', () => {
    expect(() => loadDatabaseUrl({}, 'sales-crm')).toThrow(/DB_PORT and WORKTREE/);
  });
});
