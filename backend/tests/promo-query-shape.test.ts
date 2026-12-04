import { describe, expect, it } from 'vitest';
import { drizzle } from 'drizzle-orm/mysql2';
import type { Pool } from 'mysql2/promise';
import { createPromoRepository } from '../src/repositories/promo.repository.js';

describe('promo correlated usage query', () => {
  it('keeps joined columns qualified inside the outer single-table selection', async () => {
    const queries: string[] = [];
    const client = {
      query: async (options: { sql: string }) => {
        queries.push(options.sql);
        return [[], []];
      },
    };
    const repository = createPromoRepository(
      drizzle({ client: client as unknown as Pool }),
    );
    await repository.listPromos();
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain('count(distinct `bookings`.`id`)');
    expect(queries[0]).toContain('`payments`.`booking_id` = `bookings`.`id`');
    expect(queries[0]).toContain('`bookings`.`promo_id` = `promos`.`id`');
    expect(queries[0]).toContain(
      '`promo_usages`.`booking_id` = `bookings`.`id`',
    );
    expect(queries[0]).toContain(
      '`cleaner_assignments`.`booking_id` = `bookings`.`id`',
    );
    expect(queries[0]).not.toMatch(/where `\w+` = `id`/i);
  });

  it('hides exhausted global quota from banners without filtering per customer', async () => {
    const queries: string[] = [];
    const client = {
      query: async (options: { sql: string }) => {
        queries.push(options.sql);
        return [[], []];
      },
    };
    const repository = createPromoRepository(
      drizzle({ client: client as unknown as Pool }),
    );

    await repository.listBanners();

    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain('`promos`.`quota` is null or `promos`.`used_count` < `promos`.`quota`');
    expect(queries[0]).not.toContain('promo_usages');
    expect(queries[0]).not.toContain('per_customer_limit');
  });
});
