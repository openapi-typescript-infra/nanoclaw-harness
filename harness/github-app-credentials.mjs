// Operator-only: run on the coordinator host, never inside an agent container.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createSign } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createOneCliCredentialConnection } from '../.claude/skills/add-onecli/scripts/provider-credentials.ts';
export async function refresh(
  config,
  { root = process.cwd(), fetchImpl = fetch, connection = createOneCliCredentialConnection } = {},
) {
  const { appId, installationId, repository, keyFile, name } = config;
  if (
    !/^[0-9]+$/.test(String(appId)) ||
    !/^[0-9]+$/.test(String(installationId)) ||
    !/^[-A-Za-z0-9_.]+\/[-A-Za-z0-9_.]+$/.test(repository) ||
    !/^[-A-Za-z0-9 ]{1,60}$/.test(name ?? '')
  )
    throw Error('Invalid operator configuration.');
  const stat = await fs.lstat(keyFile);
  if (!stat.isFile() || stat.mode & 0o077)
    throw Error('Private key must be a regular file with mode 0600 or stricter.');
  const key = await fs.readFile(keyFile);
  const enc = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = enc({ alg: 'RS256', typ: 'JWT' }) + '.' + enc({ iat: now - 60, exp: now + 540, iss: String(appId) });
  const signer = createSign('RSA-SHA256');
  signer.update(unsigned);
  const jwt = unsigned + '.' + signer.sign(key).toString('base64url');
  const headers = {
    authorization: 'Bearer ' + jwt,
    accept: 'application/vnd.github+json',
    'user-agent': 'NanoClaw-Company-GitHub',
  };
  async function mint(permissions) {
    const r = await fetchImpl(`https://api.github.com/app/installations/${installationId}/access_tokens`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ repositories: [repository.split('/')[1]], permissions }),
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    if (!r.ok) throw Error(`GitHub token refresh failed (HTTP ${r.status}); credentials were not logged.`);
    const token = await r.json();
    if (typeof token.token !== 'string' || Date.parse(token.expires_at) < Date.now() + 300000)
      throw Error('GitHub returned an invalid or nearly expired token.');
    const check = await fetchImpl('https://api.github.com/installation/repositories', {
      headers: { ...headers, authorization: 'Bearer ' + token.token },
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    if (!check.ok) throw Error('Cannot verify repository scope.');
    const b = await check.json();
    if (b.total_count !== 1 || b.repositories?.[0]?.full_name?.toLowerCase() !== repository.toLowerCase())
      throw Error('Token is not restricted to the configured repository.');
    return token;
  }
  const write = await mint({
    contents: 'write',
    pull_requests: 'write',
    metadata: 'read',
    actions: 'read',
    checks: 'read',
    statuses: 'read',
  });
  const read = await mint({ contents: 'read', pull_requests: 'read', metadata: 'read' });
  const specs = [
    ['codeApi', `${name} code API`, 'api.github.com', `/repos/${repository}*`, 'Bearer {value}', write.token],
    [
      'codeGit',
      `${name} code Git`,
      'github.com',
      `/${repository}.git*`,
      'Basic {value}',
      Buffer.from('x-access-token:' + write.token).toString('base64'),
    ],
    ['reviewApi', `${name} review API`, 'api.github.com', `/repos/${repository}*`, 'Bearer {value}', read.token],
  ];
  const ids = {};
  for (const [kind, label, hostPattern, pathPattern, valueFormat, value] of specs) {
    const vault = connection(
      {
        name: label,
        type: 'generic',
        hostPattern,
        pathPattern,
        injectionConfig: { headerName: 'Authorization', valueFormat },
      },
      undefined,
      undefined,
      fetchImpl,
      root,
    );
    ids[kind] = await vault.save(value, await vault.find());
  }
  // IDs are not credentials. Grants remain operator-owned and survive refresh.
  const receipt = { repository, ids, expiresAt: write.expires_at, refreshedAt: new Date().toISOString() };
  await fs.writeFile(path.join(path.dirname(keyFile), 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n', {
    mode: 0o600,
  });
  return receipt;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const config = JSON.parse(await fs.readFile(process.argv[2], 'utf8'));
    console.log(JSON.stringify(await refresh(config)));
  } catch {
    console.error(
      'GitHub App credential refresh failed. Check the protected operator configuration, key permissions, installation and gateway connectivity. No credentials were logged.',
    );
    process.exitCode = 1;
  }
}
