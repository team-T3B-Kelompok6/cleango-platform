import { beforeEach, describe, expect, it, vi } from 'vitest';
import mysql from 'mysql2/promise';
import { createDrizzleClient } from '../src/db/client.js';

beforeEach(() => {
  // pastikan spy tes sebelumnya tidak menumpuk; createPool tetap pass-through asli
  vi.restoreAllMocks();
});

type ClientConfig = Parameters<typeof createDrizzleClient>[0];

describe('createDrizzleClient', () => {
  // port 9 dummy: klien harus lazy, tidak boleh membuka koneksi/query
  const qaConfig = {
    host: '127.0.0.1',
    port: 9,
    user: 'qa_user',
    password: 'qa_pass',
    database: 'cleango',
  };

  it('membuat klien lazy dari konfigurasi eksplisit tanpa menjalankan query', async () => {
    const client = createDrizzleClient(qaConfig);
    try {
      expect(client).toBeDefined();
      expect(typeof client.close).toBe('function');
      expect(client.db).toBeDefined();
    } finally {
      await client.close();
    }
  });

  it('menerima password kosong yang diberikan eksplisit sebagai klien lazy', async () => {
    const client = createDrizzleClient({ ...qaConfig, password: '' });
    try {
      expect(client.db).toBeDefined();
    } finally {
      await client.close();
    }
  });

  const kasusTidakValid: Array<[string, Record<string, unknown>]> = [
    ['host kosong', { host: '' }],
    ['user kosong', { user: '' }],
    ['database kosong', { database: '' }],
    ['port 0', { port: 0 }],
    ['port 65536', { port: 65536 }],
    ['port noninteger', { port: 33.5 }],
    ['password undefined', { password: undefined }],
  ];

  it.each(kasusTidakValid)('menolak %s sebelum koneksi', (_label, patch) => {
    // cast: tipe menolak pada kompilasi, validasi runtime harus menolak sebelum koneksi
    const bad = { ...qaConfig, ...patch } as unknown as ClientConfig;
    expect(() => createDrizzleClient(bad)).toThrow();
  });

  it('menggunakan opsi pool sama dengan koneksi lama tanpa membuka koneksi', async () => {
    const createPoolSpy = vi.spyOn(mysql, 'createPool');
    const client = createDrizzleClient(qaConfig);
    try {
      expect(createPoolSpy).toHaveBeenCalledTimes(1);
      expect(createPoolSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          host: qaConfig.host,
          port: qaConfig.port,
          user: qaConfig.user,
          password: qaConfig.password,
          database: qaConfig.database,
          waitForConnections: true,
          connectionLimit: 10,
          queueLimit: 0,
          decimalNumbers: true,
          timezone: 'Z',
        })
      );
    } finally {
      await client.close();
      createPoolSpy.mockRestore();
    }
  });
});
