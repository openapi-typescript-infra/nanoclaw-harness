import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';
const exec = promisify(execFile);
const sha = /^[a-f0-9]{40}$/;
const uuid = /^[a-f0-9-]{36}$/;
const repoPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const forbidden =
  /(^|\/)(\.env(?:\..*)?|[^/]*\.(?:pem|key|p12|pfx)|id_rsa|id_ed25519|credentials(?:\.json)?|service-account[^/]*\.json)$|^\.github\/workflows\//i;

export function createChangeService({
  repositories,
  root = path.resolve('github-changes'),
  request = github,
  git = runGit,
} = {}) {
  const allowed = new Map(repositories.map((r) => [r.toLowerCase(), r]));
  if (!allowed.size || repositories.some((r) => !repoPattern.test(r)))
    throw Error('Configure an explicit repository allowlist.');
  const repoPath = (repo) => '/repos/' + repo.split('/').map(encodeURIComponent).join('/');
  async function state(id) {
    if (!uuid.test(id ?? '')) throw Error('Invalid workspace ID.');
    const dir = path.join(root, id);
    const value = JSON.parse(await fs.readFile(path.join(dir, 'state.json'), 'utf8'));
    if (!allowed.has(value.repository?.toLowerCase()) || !sha.test(value.baseSha) || value.branch !== `grover/${id}`)
      throw Error('Workspace metadata is invalid.');
    const checkout = path.join(dir, 'repository');
    if ((await fs.lstat(checkout)).isSymbolicLink()) throw Error('Workspace symlink refused.');
    return { dir, checkout, value };
  }
  const save = (dir, value) => fs.writeFile(path.join(dir, 'state.json'), JSON.stringify(value), { mode: 0o600 });
  return {
    async prepare({ repository }) {
      const repo = typeof repository === 'string' && allowed.get(repository.toLowerCase());
      if (!repo) throw Error('Repository is not allowlisted.');
      const info = await request(repoPath(repo));
      if (!info.default_branch || info.archived || info.disabled)
        throw Error('Repository is not available for changes.');
      const base = await request(`${repoPath(repo)}/commits/${encodeURIComponent(info.default_branch)}`);
      if (!sha.test(base.sha)) throw Error('GitHub did not return a complete base revision.');
      const id = randomUUID(),
        dir = path.join(root, id),
        checkout = path.join(dir, 'repository');
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      await git([
        'clone',
        '--no-checkout',
        '--single-branch',
        '--branch',
        info.default_branch,
        '--',
        `https://github.com/${repo}.git`,
        checkout,
      ]);
      await git(['checkout', '--detach', base.sha], checkout);
      const value = { repository: repo, baseBranch: info.default_branch, baseSha: base.sha, branch: `grover/${id}` };
      await save(dir, value);
      return { workspace_id: id, path: checkout, repository: repo, base_branch: value.baseBranch, base_sha: base.sha };
    },
    async publish({ workspace_id, title, body, validation }) {
      for (const [name, value, max] of [
        ['title', title, 200],
        ['body', body, 50000],
        ['validation', validation, 10000],
      ])
        if (typeof value !== 'string' || !value.trim() || value.length > max)
          throw Error(`A nonempty ${name} is required (maximum ${max} characters).`);
      const { dir, checkout, value } = await state(workspace_id);
      const route = repoPath(value.repository);
      const expectedRemote = `https://github.com/${value.repository}.git`;
      if ((await git(['remote', 'get-url', 'origin'], checkout)).trim() !== expectedRemote)
        throw Error('Workspace remote changed.');
      const head = (await git(['rev-parse', 'HEAD'], checkout)).trim();
      if (head !== (value.commit ?? value.baseSha))
        throw Error('Workspace commits changed; prepare a new workspace. The publication tool owns commits.');
      if (value.pr) {
        const pr = await request(`${route}/pulls/${value.pr}`);
        if (
          !pr.draft ||
          pr.base?.ref !== value.baseBranch ||
          pr.head?.sha !== value.commit ||
          pr.head?.ref !== value.branch
        )
          throw Error('Published PR revision changed.');
        return { url: pr.html_url, number: pr.number, draft: pr.draft, head_sha: pr.head.sha };
      }
      if (!value.commit) {
        const untracked = (await git(['ls-files', '--others', '--exclude-standard', '-z'], checkout))
          .split('\0')
          .filter(Boolean);
        const tracked = (await git(['diff', 'HEAD', '--name-only', '-z'], checkout)).split('\0').filter(Boolean);
        const files = [...new Set([...tracked, ...untracked])];
        if (!files.length) throw Error('No changes to publish.');
        if (files.length > 200)
          throw Error('More than 200 changed files; nothing published. Split the task explicitly.');
        if (files.some((f) => forbidden.test(f)))
          throw Error('Workflow or credential paths changed; nothing published.');
        if ((await git(['ls-files', '--stage'], checkout)).split('\n').some((line) => line.startsWith('160000 ')))
          throw Error('Submodules are not supported; nothing published.');
        let bytes = 0;
        for (const file of files) {
          const p = path.resolve(checkout, file);
          if (!p.startsWith(checkout + path.sep)) throw Error('Changed path is outside the workspace.');
          try {
            const st = await fs.lstat(p);
            bytes += st.size;
            if (st.size > 10 * 1024 * 1024) throw Error('Changed file exceeds 10 MB; nothing published.');
          } catch (e) {
            if (e.code !== 'ENOENT') throw e;
          }
        }
        if (bytes > 50 * 1024 * 1024) throw Error('Change exceeds 50 MB; nothing published.');
        await git(['add', '--all', '--', '.'], checkout);
        await git(['diff', '--cached', '--check'], checkout);
        await git(
          ['-c', 'user.name=Grover', '-c', 'user.email=grover@users.noreply.github.com', 'commit', '-m', title],
          checkout,
        );
        value.commit = (await git(['rev-parse', 'HEAD'], checkout)).trim();
        value.validation = validation;
        await save(dir, value);
      } else if ((await git(['status', '--porcelain'], checkout)).trim())
        throw Error('Workspace changed after publication started; restore it or prepare a new workspace.');
      // Never push to the base branch; never force-update or delete a ref.
      await git(['push', 'origin', `HEAD:refs/heads/${value.branch}`], checkout);
      // Recover from a lost create response without creating duplicate PRs.
      const existing = await request(
        `${route}/pulls?state=open&head=${encodeURIComponent(value.repository.split('/')[0] + ':' + value.branch)}`,
      );
      const pr = existing.length
        ? existing[0]
        : await request(`${route}/pulls`, {
            method: 'POST',
            body: {
              title,
              body: `${body}\n\nValidation:\n${value.validation}`,
              head: value.branch,
              base: value.baseBranch,
              draft: true,
              maintainer_can_modify: true,
            },
          });
      const verified = await request(`${route}/pulls/${pr.number}`);
      if (
        !verified.draft ||
        verified.head?.sha !== value.commit ||
        verified.head?.ref !== value.branch ||
        verified.base?.ref !== value.baseBranch
      )
        throw Error('PR exists but its draft/revision could not be verified. Inspect GitHub before retrying.');
      value.pr = verified.number;
      await save(dir, value);
      return { url: verified.html_url, number: verified.number, draft: true, head_sha: value.commit };
    },
  };
}
async function runGit(args, cwd) {
  try {
    const r = await exec(
      'git',
      [
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'credential.helper=',
        '-c',
        'protocol.file.allow=never',
        '-c',
        'protocol.ext.allow=never',
        ...args,
      ],
      {
        cwd,
        encoding: 'utf8',
        timeout: 180000,
        maxBuffer: 16 * 1024 * 1024,
        env: {
          ...process.env,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_TERMINAL_PROMPT: '0',
          GIT_LFS_SKIP_SMUDGE: '1',
        },
      },
    );
    return r.stdout;
  } catch {
    throw Error(
      'Git operation failed; check repository gateway access or workspace state. No credential details are logged.',
    );
  }
}
async function github(route, { method = 'GET', body } = {}) {
  const r = await fetch('https://api.github.com' + route, {
    method,
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': 'NanoClaw-GitHub-Change',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok)
    throw Error(
      `GitHub returned HTTP ${r.status}; check installation access. Publication may have created a branch; retry the same workspace.`,
    );
  return r.json();
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repositories = (process.env.GITHUB_ALLOWED_REPOSITORIES ?? '').split(',').filter(Boolean);
  const service = createChangeService({ repositories });
  const tools = [
    {
      name: 'github_change_prepare',
      description: 'Clone an allowlisted repository at its current default branch into an isolated task workspace.',
      inputSchema: {
        type: 'object',
        properties: { repository: { type: 'string', enum: repositories } },
        required: ['repository'],
        additionalProperties: false,
      },
    },
    {
      name: 'github_change_publish',
      description:
        'Commit the complete change, push a new grover branch, and open a verified draft PR. Retry the same workspace after a failure.',
      inputSchema: {
        type: 'object',
        properties: {
          workspace_id: { type: 'string' },
          title: { type: 'string' },
          body: { type: 'string' },
          validation: { type: 'string' },
        },
        required: ['workspace_id', 'title', 'body', 'validation'],
        additionalProperties: false,
      },
    },
  ];
  const send = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
  for await (const line of readline.createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      continue;
    }
    if (m.id === undefined) continue;
    try {
      if (m.method === 'initialize')
        send(m.id, {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'github-change', version: '1.0.0' },
        });
      else if (m.method === 'tools/list') send(m.id, { tools });
      else if (m.method === 'ping') send(m.id, {});
      else if (m.method === 'tools/call') {
        const fn =
          m.params?.name === 'github_change_prepare'
            ? 'prepare'
            : m.params?.name === 'github_change_publish'
              ? 'publish'
              : null;
        if (!fn) throw Error('Unknown tool.');
        send(m.id, { content: [{ type: 'text', text: JSON.stringify(await service[fn](m.params.arguments ?? {})) }] });
      } else throw Error('Unsupported method.');
    } catch (e) {
      send(m.id, { isError: true, content: [{ type: 'text', text: e.message }] });
    }
  }
}
