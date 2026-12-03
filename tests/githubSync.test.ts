import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { loadConfig } from '../src/config/env.js';
import {
  ContextGitHubSyncService,
  type GitHubSyncConfig,
  type GitRunner,
  parseGitHubRepoFromUrl,
  sanitizeSecretText,
} from '../src/services/githubSyncService.js';

const execFileAsync = promisify(execFile);

function withTempDir(fn: (dir: string) => Promise<void> | void): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poolchan-ghsync-'));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
}

function makeConfig(overrides: Partial<GitHubSyncConfig> = {}): GitHubSyncConfig {
  return {
    githubSyncEnabled: true,
    githubToken: 'ghp_test_secret_token_123456',
    githubRepo: 'chefkozaki/Pool-chan',
    githubBranch: 'main',
    githubSyncMode: 'api',
    githubGitAuthorName: 'Pool-chan Bot',
    githubGitAuthorEmail: 'pool-chan-bot@users.noreply.github.com',
    ...overrides,
  };
}

test('loadConfig parses GitHub sync settings and auto-enables when GITHUB_TOKEN is provided', () => {
  const emptyCfg = loadConfig({});
  assert.equal(emptyCfg.githubSyncEnabled, false);
  assert.equal(emptyCfg.githubBranch, 'main');
  assert.equal(emptyCfg.githubSyncMode, 'auto');

  const withTokenCfg = loadConfig({
    GITHUB_TOKEN: 'github_pat_abc',
    GITHUB_REPO: 'owner/repo',
    GITHUB_BRANCH: 'prod',
    GITHUB_SYNC_MODE: 'api',
  });
  assert.equal(withTokenCfg.githubSyncEnabled, true);
  assert.equal(withTokenCfg.githubRepo, 'owner/repo');
  assert.equal(withTokenCfg.githubBranch, 'prod');
  assert.equal(withTokenCfg.githubSyncMode, 'api');

  const disabledExplicitly = loadConfig({
    GITHUB_TOKEN: 'github_pat_abc',
    GITHUB_SYNC_ENABLED: 'false',
  });
  assert.equal(disabledExplicitly.githubSyncEnabled, false);
});

test('parseGitHubRepoFromUrl extracts owner/repo across HTTPS and SSH formats', () => {
  assert.equal(
    parseGitHubRepoFromUrl('https://github.com/chefkozaki/Pool-chan.git'),
    'chefkozaki/Pool-chan',
  );
  assert.equal(
    parseGitHubRepoFromUrl('https://x-access-token:secret@github.com/chefkozaki/Pool-chan'),
    'chefkozaki/Pool-chan',
  );
  assert.equal(
    parseGitHubRepoFromUrl('git@github.com:chefkozaki/Pool-chan.git'),
    'chefkozaki/Pool-chan',
  );
  assert.equal(
    parseGitHubRepoFromUrl('ssh://git@github.com/chefkozaki/Pool-chan.git'),
    'chefkozaki/Pool-chan',
  );
  assert.equal(parseGitHubRepoFromUrl('https://gitlab.com/foo/bar.git'), null);
  assert.equal(parseGitHubRepoFromUrl(''), null);
});

test('sanitizeSecretText masks raw token and base64 basic auth credentials', () => {
  const token = 'ghp_super_secret_token_999';
  const b64 = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
  const raw = `fatal: Authorization: Basic ${b64} failed for https://x-access-token:${token}@github.com/a/b.git`;
  const sanitized = sanitizeSecretText(raw, token);

  assert.ok(!sanitized.includes(token));
  assert.ok(!sanitized.includes(b64));
  assert.ok(sanitized.includes('***'));
});

test('ContextGitHubSyncService returns skipped when disabled', async () => {
  const service = new ContextGitHubSyncService(makeConfig({ githubSyncEnabled: false }));
  const result = await service.sync({
    filePath: path.join(process.cwd(), 'context.md'),
    content: '# Pool-chan',
    commitMessage: 'chore: test',
  });
  assert.equal(result.status, 'skipped');
});

test('ContextGitHubSyncService API mode creates, updates, detects noop, and retries on 409', async () => {
  await withTempDir(async (dir) => {
    const filePath = path.join(dir, 'context.md');

    // 1. Create on 404 -> PUT 201
    {
      const requests: Array<{ method: string; body?: Record<string, unknown> }> = [];
      const mockFetch: typeof fetch = async (_url, init) => {
        const method = init?.method ?? 'GET';
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
        requests.push({ method, body });
        if (method === 'GET') {
          return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
        }
        return new Response(
          JSON.stringify({
            commit: { sha: 'abc1234567890', html_url: 'https://github.com/chefkozaki/Pool-chan/commit/abc1234567890' },
          }),
          { status: 201 },
        );
      };

      const service = new ContextGitHubSyncService(makeConfig({ repoRoot: dir, fetchFn: mockFetch }));
      const res = await service.sync({
        filePath,
        content: '# New Context\nHello',
        commitMessage: 'chore(train): add #1',
      });

      assert.equal(res.status, 'synced');
      assert.equal(res.method, 'api');
      assert.equal(res.commitSha, 'abc1234567890');
      assert.equal(requests.length, 2);
      assert.equal(requests[1]?.body?.sha, undefined);
    }

    // 2. Noop when remote content matches
    {
      const content = '# Same Content';
      const mockFetch: typeof fetch = async () =>
        new Response(
          JSON.stringify({
            sha: 'sha-1',
            encoding: 'base64',
            content: Buffer.from(content, 'utf8').toString('base64'),
          }),
          { status: 200 },
        );

      const service = new ContextGitHubSyncService(makeConfig({ repoRoot: dir, fetchFn: mockFetch }));
      const res = await service.sync({ filePath, content, commitMessage: 'noop' });
      assert.equal(res.status, 'noop');
      assert.equal(res.method, 'api');
    }

    // 3. Update with existing sha and retry once on 409 conflict
    {
      let getCount = 0;
      let putCount = 0;
      const putShas: Array<unknown> = [];
      const mockFetch: typeof fetch = async (_url, init) => {
        const method = init?.method ?? 'GET';
        if (method === 'GET') {
          getCount += 1;
          const sha = getCount === 1 ? 'sha-old' : 'sha-fresh';
          return new Response(
            JSON.stringify({
              sha,
              encoding: 'base64',
              content: Buffer.from(`old-${getCount}`, 'utf8').toString('base64'),
            }),
            { status: 200 },
          );
        }
        putCount += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        putShas.push(body.sha);
        if (putCount === 1) {
          return new Response(JSON.stringify({ message: 'Conflict' }), { status: 409 });
        }
        return new Response(JSON.stringify({ commit: { sha: 'def999999' } }), { status: 200 });
      };

      const service = new ContextGitHubSyncService(makeConfig({ repoRoot: dir, fetchFn: mockFetch }));
      const res = await service.sync({
        filePath,
        content: '# Updated Context',
        commitMessage: 'chore(train): update',
      });

      assert.equal(res.status, 'synced');
      assert.equal(res.commitSha, 'def999999');
      assert.equal(getCount, 2);
      assert.equal(putCount, 2);
      assert.deepEqual(putShas, ['sha-old', 'sha-fresh']);
    }
  });
});

test('ContextGitHubSyncService git CLI mode commits only context.md, passes non-persisted auth env, and detects noop', async () => {
  await withTempDir(async (dir) => {
    const workDir = path.join(dir, 'work');
    execFileSync('git', ['init', '-b', 'main', workDir], { stdio: 'ignore' });
    execFileSync('git', ['-C', workDir, 'config', 'user.name', 'Test User'], { stdio: 'ignore' });
    execFileSync('git', ['-C', workDir, 'config', 'user.email', 'test@example.com'], {
      stdio: 'ignore',
    });
    execFileSync(
      'git',
      ['-C', workDir, 'remote', 'add', 'origin', 'https://github.com/chefkozaki/Pool-chan.git'],
      { stdio: 'ignore' },
    );

    const contextPath = path.join(workDir, 'context.md');
    const otherPath = path.join(workDir, 'other.txt');
    fs.writeFileSync(contextPath, '# Initial Context\n', 'utf8');
    fs.writeFileSync(otherPath, 'initial other\n', 'utf8');
    execFileSync('git', ['-C', workDir, 'add', '.'], { stdio: 'ignore' });
    execFileSync('git', ['-C', workDir, 'commit', '-m', 'init'], { stdio: 'ignore' });

    // Modify both context.md and unrelated other.txt
    const updatedContext = '# Initial Context\n\nNew trained knowledge\n';
    fs.writeFileSync(contextPath, updatedContext, 'utf8');
    fs.writeFileSync(otherPath, 'should NOT be committed!\n', 'utf8');

    const pushCalls: Array<{ args: string[]; extraEnv?: NodeJS.ProcessEnv }> = [];
    const hybridGitRunner: GitRunner = async (args, cwd, extraEnv) => {
      if (args[0] === 'push') {
        pushCalls.push({ args, extraEnv });
        return { stdout: '', stderr: '' };
      }
      const res = await execFileAsync('git', args, {
        cwd,
        env: extraEnv ?? process.env,
        windowsHide: true,
      });
      return { stdout: String(res.stdout ?? ''), stderr: String(res.stderr ?? '') };
    };

    const token = 'ghp_git_cli_secret_456';
    const service = new ContextGitHubSyncService(
      makeConfig({
        githubToken: token,
        githubRepo: '', // auto-detected from origin remote
        githubBranch: 'main',
        githubSyncMode: 'auto',
        repoRoot: workDir,
        gitRunner: hybridGitRunner,
      }),
    );

    const res1 = await service.sync({
      filePath: contextPath,
      content: updatedContext,
      commitMessage: 'chore(train): add context #1',
    });

    assert.equal(res1.status, 'synced');
    assert.equal(res1.method, 'git');
    assert.equal(res1.repo, 'chefkozaki/Pool-chan');
    assert.ok(res1.commitSha);

    // Verify commit in HEAD modified context.md and left other.txt untouched
    const committedContext = execFileSync(
      'git',
      ['-C', workDir, 'show', 'HEAD:context.md'],
      { encoding: 'utf8' },
    );
    const committedOther = execFileSync(
      'git',
      ['-C', workDir, 'show', 'HEAD:other.txt'],
      { encoding: 'utf8' },
    );
    assert.equal(committedContext, updatedContext);
    assert.equal(committedOther, 'initial other\n');

    // Verify push used clean URL + transient GIT_CONFIG extraheader (not written to .git/config)
    assert.equal(pushCalls.length, 1);
    assert.deepEqual(pushCalls[0]?.args, [
      'push',
      'https://github.com/chefkozaki/Pool-chan.git',
      'HEAD:refs/heads/main',
    ]);
    assert.equal(pushCalls[0]?.extraEnv?.GIT_TERMINAL_PROMPT, '0');
    assert.equal(
      pushCalls[0]?.extraEnv?.GIT_CONFIG_KEY_0,
      'http.https://github.com/.extraheader',
    );
    const expectedB64 = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
    assert.equal(
      pushCalls[0]?.extraEnv?.GIT_CONFIG_VALUE_0,
      `AUTHORIZATION: basic ${expectedB64}`,
    );

    // Second call with unchanged context.md returns noop and does not push
    const res2 = await service.sync({
      filePath: contextPath,
      content: updatedContext,
      commitMessage: 'chore(train): duplicate',
    });
    assert.equal(res2.status, 'noop');
    assert.equal(res2.method, 'git');
    assert.equal(pushCalls.length, 1);
  });
});
