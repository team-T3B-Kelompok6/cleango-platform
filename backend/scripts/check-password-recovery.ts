// Owner-authorized live transport check. Never submits a new password.
import { open, readFile, writeFile, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { forgotPassword } from '../src/modules/auth/customer/password-reset.controller.js';
import { database, closeDatabase } from '../src/config/database.js';
import { users } from '../src/models/users.js';
import { passwordResetOtps } from '../src/models/password-reset-otps.js';
import { hashPasswordResetToken } from '../src/lib/password-reset-token.js';

const budgetFile = 'D:/LX/Memory/PrivateTests/cleango-recovery-budget.json';
const channel = process.argv[2];
if (channel !== 'email')
  throw Error('Select one approved channel.');
type Attempt = {
  channel: string;
  at: string;
  http?: number;
  errorCode?: number;
};
type Budget = {
  maxAttempts: number;
  allowed: { email: string };
  attempts: Attempt[];
};
const lock = await open(`${budgetFile}.lock`, 'wx');
const originalFetch = globalThis.fetch;
const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
let http = 0;
let credentialHash: string | undefined;
const receipts: Attempt[] = [];
try {
  const budget: Budget = JSON.parse(
    (await readFile(budgetFile, 'utf8')).replace(/^\uFEFF/, ''),
  );
  if (budget.maxAttempts !== 6 || !Array.isArray(budget.attempts))
    throw Error('Invalid approved test budget.');
  const identifier = budget.allowed[channel];
  if (!identifier) throw Error('No approved recipient for this channel.');
  const [identityRows] = await database.execute(
    sql`SELECT @@datadir AS datadir, @@port AS port`,
  );
  const identity = Array.isArray(identityRows) ? identityRows[0] : undefined;
  if (
    !identity ||
    typeof identity !== 'object' ||
    typeof Reflect.get(identity, 'datadir') !== 'string' ||
    String(Reflect.get(identity, 'datadir'))
      .replaceAll('\\', '/')
      .replace(/\/$/, '')
      .toLowerCase() !==
      'd:/alat tempur/fly env/flyenv-data/server/mysql/data-26.7' ||
    Number(Reflect.get(identity, 'port')) !== 3306
  )
    throw Error('Unexpected database instance; no live request issued.');
  const [user] = await database
    .select({
      id: users.id,
      hash: users.passwordHash,
      changed: users.passwordChangedAt,
    })
    .from(users)
    .where(eq(users.email, identifier))
    .limit(1);
  const before = digest(user);
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const resend = url === 'https://api.resend.com/emails';
    if (init?.method !== 'POST' || !resend)
      throw Error('Unexpected network request denied.');
    if (budget.attempts.length >= budget.maxAttempts)
      throw Error('Approved message budget exhausted.');
    const body = JSON.parse(String(init.body));
    if (body.to?.length !== 1 || body.to[0] !== identifier)
      throw Error('Recipient is not authorized.');
    const reset = String(body.text)
      .split('\n')
      .find((line: string) => /^https?:\/\//.test(line));
    const token = reset
      ? new URLSearchParams(new URL(reset).hash.slice(1)).get('token')
      : null;
    if (!token) throw Error('Email must contain a reset link.');
    credentialHash = hashPasswordResetToken(token);
    // Count before issuing the request, including rejected and timed-out sends.
    const receipt: Attempt = { channel, at: new Date().toISOString() };
    budget.attempts.push(receipt);
    receipts.push(receipt);
    await writeFile(budgetFile, JSON.stringify(budget, null, 2));
    const response = await originalFetch(input, init);
    receipt.http = response.status;
    const providerResult = (await response
      .clone()
      .json()
      .catch(() => ({}))) as { code?: number };
    if (typeof providerResult.code === 'number') receipt.errorCode = providerResult.code;
    await writeFile(budgetFile, JSON.stringify(budget, null, 2));
    return response;
  };
  let controllerError: string | undefined;
  const response = {
    status(value: number) {
      http = value;
      return this;
    },
    json() {
      return this;
    },
  };
  await forgotPassword(
    { body: { identifier, channel } } as Request,
    response as unknown as Response,
    (error) => {
      controllerError =
        typeof error?.statusCode === 'number'
          ? `HTTP_${error.statusCode}`
          : 'request_failed';
    },
  );
  const [afterUser] = user
    ? await database
        .select({
          id: users.id,
          hash: users.passwordHash,
          changed: users.passwordChangedAt,
        })
        .from(users)
        .where(eq(users.id, user.id))
    : [];
  const [credential] = user
    ? await database
        .select({ hash: passwordResetOtps.codeHash })
        .from(passwordResetOtps)
        .where(
          and(
            eq(passwordResetOtps.userId, user.id),
            eq(passwordResetOtps.channel, channel),
          ),
        )
        .orderBy(desc(passwordResetOtps.id))
        .limit(1)
    : [];
  const proof = {
    channel,
    controllerHttp: http,
    controllerError,
    attemptsUsed: budget.attempts.length,
    maxAttempts: budget.maxAttempts,
    receipts,
    providerAccepted: receipts.some(
      (item) => item.http && item.http >= 200 && item.http < 300,
    ),
    credentialHashMatched: Boolean(
      credentialHash && credential?.hash === credentialHash,
    ),
    passwordUnchanged: before === digest(afterUser),
    accountCreated: false,
    passwordResetSubmitted: false,
    at: new Date().toISOString(),
  };
  const evidence = process.env.RECOVERY_TEST_PROOF;
  if (evidence) await writeFile(evidence, JSON.stringify(proof, null, 2));
  console.log(JSON.stringify(proof));
} catch (error) {
  console.log(
    JSON.stringify({
      channel,
      success: false,
      failure: error instanceof Error ? error.name : 'unknown',
      sendsThisRun: receipts.length,
    }),
  );
  process.exitCode = 1;
} finally {
  globalThis.fetch = originalFetch;
  await closeDatabase();
  await lock.close();
  await unlink(`${budgetFile}.lock`);
}
