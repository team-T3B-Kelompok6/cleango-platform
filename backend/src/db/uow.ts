import type { UnitOfWorkPort } from '../types/unit-of-work.js';
import type { createDrizzleClient } from './client.js';

type Db = ReturnType<typeof createDrizzleClient>['db'];
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export function createDrizzleUnitOfWork<TScope>(
  database: Db,
  makeScope: (tx: Tx) => TScope
): UnitOfWorkPort<TScope> {
  return {
    run: <TResult>(work: (scope: TScope) => Promise<TResult>): Promise<TResult> =>
      database.transaction((tx) => work(makeScope(tx))),
  };
}
