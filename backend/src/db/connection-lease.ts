import { bindExistingDatabase } from './bind-existing.js';
import type { ConnectionLease, ConnectionSource } from '../types/connection-lease.js';

type LeaseState = 'active' | 'released' | 'destroyed';

export async function leaseConnection(source: ConnectionSource): Promise<ConnectionLease> {
  const connection = await source.getConnection();
  const db = bindExistingDatabase(connection);
  let state: LeaseState = 'active';

  const release = (): void => {
    if (state !== 'active') return;
    state = 'released';
    connection.release();
  };

  const destroy = (): void => {
    if (state !== 'active') return;
    state = 'destroyed';
    try {
      connection.destroy();
    } catch {
      // Kegagalan destroy tidak boleh menutupi hasil atau error bisnis.
    }
  };

  return {
    db,
    connection,
    release,
    destroy,
    dispose: release,
  };
}
