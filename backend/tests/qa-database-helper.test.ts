/**
 * Unit test untuk qa-database.ts — tanpa DB, network, atau akun nyata.
 * Semua skenario memakai fake metadata pool dan vi.stubEnv/resetModules.
 */
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import path from 'node:path';

// Root proyek asli (absolut) sebagai nilai kontrol.
const REAL_ROOT = path.resolve(
  import.meta.dirname ?? path.dirname(new URL(import.meta.url).pathname),
  '../..',
);

// Helper: import ulang modul setelah env diatur.
async function loadHelper() {
  return import('./helpers/qa-database.ts?t=' + Date.now());
}

// Helper: buat fake pool yang mengembalikan metadata tertentu.
function fakePool(port: number, datadir: string) {
  return {
    query: vi.fn().mockResolvedValue([[{ port, datadir }]]),
  };
}

describe('getWorkspaceRoot', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('menggunakan CLEANGO_QA_WORKSPACE_ROOT jika diisi dan absolut', async () => {
    vi.stubEnv('CLEANGO_QA_WORKSPACE_ROOT', REAL_ROOT);
    vi.resetModules();
    const { getWorkspaceRoot } = await loadHelper();
    expect(getWorkspaceRoot()).toBe(REAL_ROOT);
  });

  it('menolak CLEANGO_QA_WORKSPACE_ROOT relatif', async () => {
    vi.stubEnv('CLEANGO_QA_WORKSPACE_ROOT', '../relative/path');
    vi.resetModules();
    // Error dilempar saat module load (export const WORKSPACE_ROOT = getWorkspaceRoot())
    await expect(loadHelper()).rejects.toThrow('harus path absolut');
  });

  it('fallback ke resolve(cwd, ../..) jika env kosong', async () => {
    vi.stubEnv('CLEANGO_QA_WORKSPACE_ROOT', '');
    vi.resetModules();
    const { getWorkspaceRoot } = await loadHelper();
    expect(getWorkspaceRoot()).toBe(path.resolve(process.cwd(), '../..'));
  });

  it('fallback ke resolve(cwd, ../..) jika env tidak ada', async () => {
    vi.unstubAllEnvs();
    delete process.env['CLEANGO_QA_WORKSPACE_ROOT'];
    vi.resetModules();
    const { getWorkspaceRoot } = await loadHelper();
    expect(getWorkspaceRoot()).toBe(path.resolve(process.cwd(), '../..'));
  });
});

describe('assertQaInstance', () => {
  const QA_PORT = 33307;
  const QA_DATA_DIR_PREFIX = 'qa-mysql-data-';

  beforeEach(() => {
    vi.stubEnv('CLEANGO_QA_WORKSPACE_ROOT', REAL_ROOT);
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('menerima datadir yang merupakan child langsung root dengan prefix benar', async () => {
    const { assertQaInstance } = await loadHelper();
    const datadir = path.join(REAL_ROOT, `${QA_DATA_DIR_PREFIX}test`) + path.sep;
    const pool = fakePool(QA_PORT, datadir);
    await expect(assertQaInstance(pool as never)).resolves.toBeUndefined();
  });

  it('menolak port 3306 meskipun path benar', async () => {
    const { assertQaInstance } = await loadHelper();
    const datadir = path.join(REAL_ROOT, `${QA_DATA_DIR_PREFIX}test`) + path.sep;
    const pool = fakePool(3306, datadir);
    await expect(assertQaInstance(pool as never)).rejects.toThrow(`bukan ${QA_PORT}`);
  });

  it('menolak datadir dari root lain yang berbeda', async () => {
    const { assertQaInstance } = await loadHelper();
    const otherRoot = path.resolve(REAL_ROOT, '..', 'other-project');
    const datadir = path.join(otherRoot, `${QA_DATA_DIR_PREFIX}test`) + path.sep;
    const pool = fakePool(QA_PORT, datadir);
    await expect(assertQaInstance(pool as never)).rejects.toThrow('bukan child root workspace');
  });

  it('menolak datadir tanpa prefix QA meskipun di root benar', async () => {
    const { assertQaInstance } = await loadHelper();
    const datadir = path.join(REAL_ROOT, 'mysql-data-prod') + path.sep;
    const pool = fakePool(QA_PORT, datadir);
    await expect(assertQaInstance(pool as never)).rejects.toThrow('bukan folder QA');
  });

  it('menolak datadir subfolder nested (bukan immediate child)', async () => {
    const { assertQaInstance } = await loadHelper();
    // nested: root/qa-mysql-data-test/sub — dirname-nya bukan root
    const datadir = path.join(REAL_ROOT, `${QA_DATA_DIR_PREFIX}test`, 'sub') + path.sep;
    const pool = fakePool(QA_PORT, datadir);
    await expect(assertQaInstance(pool as never)).rejects.toThrow('bukan child root workspace');
  });
});
