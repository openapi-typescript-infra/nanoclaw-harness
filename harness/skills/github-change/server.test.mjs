import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createChangeService } from './server.mjs';
const command = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
async function fixture(fn) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'github-change-'));
  try {
    const source = path.join(tmp, 'source'),
      remote = path.join(tmp, 'remote.git');
    await fs.mkdir(source);
    command(['init', '-b', 'main'], source);
    command(['config', 'user.name', 'Test'], source);
    command(['config', 'user.email', 'test@example.test'], source);
    await fs.writeFile(path.join(source, 'before.txt'), 'before\n');
    command(['add', '.'], source);
    command(['commit', '-m', 'initial'], source);
    command(['clone', '--bare', source, remote], tmp);
    const base = command(['rev-parse', 'HEAD'], source).trim();
    let created = 0,
      failAfterCreate = false,
      pr;
    const request = async (route, options) => {
      if (route === '/repos/acme/app') return { default_branch: 'main' };
      if (route.endsWith('/commits/main')) return { sha: base };
      if (route.includes('/pulls?')) return pr ? [pr] : [];
      if (route.endsWith('/pulls') && options?.method === 'POST') {
        created++;
        const ref = options.body.head;
        pr = {
          number: 7,
          draft: options.body.draft,
          html_url: 'https://github.com/acme/app/pull/7',
          head: { sha: command(['rev-parse', ref], remote).trim(), ref },
          base: { ref: options.body.base },
        };
        if (failAfterCreate) {
          failAfterCreate = false;
          throw Error('lost response');
        }
        return pr;
      }
      if (route.endsWith('/pulls/7')) return pr;
      throw Error('Unexpected API request ' + route);
    };
    const git = async (args, cwd) => {
      if (args[0] === 'clone') {
        const a = [...args];
        a[a.length - 2] = remote;
        command(a, cwd);
        command(['remote', 'set-url', 'origin', 'https://github.com/acme/app.git'], a.at(-1));
        return '';
      }
      if (args[0] === 'push') return command(['push', remote, args[2]], cwd);
      return command(['-c', 'user.name=Grover', '-c', 'user.email=grover@example.test', ...args], cwd);
    };
    const service = createChangeService({ repositories: ['acme/app'], root: path.join(tmp, 'work'), request, git });
    await fn({
      service,
      tmp,
      remote,
      base,
      created: () => created,
      loseResponse: () => {
        failAfterCreate = true;
      },
    });
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}
test('publishes complete binary, executable and deletion changes as a draft without changing main; retries a lost response', () =>
  fixture(async ({ service, remote, base, created, loseResponse }) => {
    const w = await service.prepare({ repository: 'acme/app' });
    await fs.unlink(path.join(w.path, 'before.txt'));
    await fs.writeFile(path.join(w.path, 'image.bin'), Buffer.from([0, 255, 0, 128]));
    await fs.writeFile(path.join(w.path, 'run.sh'), '#!/bin/sh\necho ok\n', { mode: 0o755 });
    await fs.symlink('run.sh', path.join(w.path, 'run-link'));
    const args = {
      workspace_id: w.workspace_id,
      title: 'Add helper',
      body: 'Adds the requested helper.',
      validation: 'Executed helper: passed.',
    };
    loseResponse();
    await assert.rejects(service.publish(args), /lost response/);
    const pr = await service.publish(args);
    assert.equal(pr.draft, true);
    assert.equal(created(), 1);
    assert.equal(command(['rev-parse', 'main'], remote).trim(), base);
    const tree = command(['ls-tree', pr.head_sha], remote);
    assert.match(tree, /100755 blob .*run.sh/);
    assert.match(tree, /120000 blob .*run-link/);
    assert.doesNotMatch(tree, /before.txt/);
    const binary = execFileSync('git', ['show', pr.head_sha + ':image.bin'], { cwd: remote });
    assert.deepEqual(binary, Buffer.from([0, 255, 0, 128]));
    assert.equal((await service.publish(args)).url, pr.url);
    assert.equal(created(), 1);
  }));
test('refuses unapproved repositories and workflow changes before pushing', () =>
  fixture(async ({ service, remote }) => {
    await assert.rejects(service.prepare({ repository: 'other/app' }), /allowlisted/);
    const w = await service.prepare({ repository: 'acme/app' });
    await fs.mkdir(path.join(w.path, '.github/workflows'), { recursive: true });
    await fs.writeFile(path.join(w.path, '.github/workflows/new.yml'), 'bad');
    await assert.rejects(
      service.publish({ workspace_id: w.workspace_id, title: 'Change', body: 'Body', validation: 'Tests' }),
      /Workflow or credential/,
    );
    assert.equal(command(['for-each-ref', '--format=%(refname)', 'refs/heads/grover/'], remote).trim(), '');
  }));
