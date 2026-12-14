import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync, verify } from 'node:crypto';
import { refresh } from './github-app-credentials.mjs';
test('refresh signs installation JWTs, restricts both tokens to one repo and preserves vault IDs', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'github-app-'));
  try {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const keyFile = path.join(root, 'key.pem');
    await fs.writeFile(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    const config = { appId: 123, installationId: 456, repository: 'acme/app', keyFile, name: 'Test Grover' };
    const minted = [],
      saved = [];
    const fetchImpl = async (url, options) => {
      if (url.endsWith('/access_tokens')) {
        const jwt = options.headers.authorization.slice(7),
          [header, payload, sig] = jwt.split('.');
        assert.equal(
          verify('RSA-SHA256', Buffer.from(header + '.' + payload), publicKey, Buffer.from(sig, 'base64url')),
          true,
        );
        assert.equal(JSON.parse(Buffer.from(payload, 'base64url')).iss, '123');
        minted.push(JSON.parse(options.body));
        return {
          ok: true,
          json: async () => ({
            token: minted.length === 1 ? 'write-token' : 'read-token',
            expires_at: new Date(Date.now() + 3600000).toISOString(),
          }),
        };
      }
      return { ok: true, json: async () => ({ total_count: 1, repositories: [{ full_name: 'acme/app' }] }) };
    };
    const connection = (descriptor) => ({
      find: async () => descriptor.name,
      save: async (value, id) => {
        saved.push({ descriptor, value, id });
        return id;
      },
    });
    const result = await refresh(config, { root, fetchImpl, connection });
    assert.deepEqual(
      minted.map((x) => x.repositories),
      [['app'], ['app']],
    );
    assert.equal(minted[0].permissions.contents, 'write');
    assert.equal(minted[1].permissions.contents, 'read');
    assert.equal(minted[1].permissions.pull_requests, 'read');
    assert.equal(saved[1].descriptor.hostPattern, 'github.com');
    assert.equal(saved[1].descriptor.pathPattern, '/acme/app.git*');
    assert.equal(saved[1].value, Buffer.from('x-access-token:write-token').toString('base64'));
    assert.equal(result.ids.codeApi, 'Test Grover code API');
    assert.doesNotMatch(await fs.readFile(path.join(root, 'receipt.json'), 'utf8'), /write-token|read-token/);
    await assert.rejects(
      refresh(config, {
        root,
        connection,
        fetchImpl: async () => ({
          ok: true,
          json: async () => ({
            token: 'bad',
            expires_at: new Date(Date.now() + 3600000).toISOString(),
            total_count: 2,
            repositories: [{ full_name: 'other/app' }],
          }),
        }),
      }),
      /scope|restricted/,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
