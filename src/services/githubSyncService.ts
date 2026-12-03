import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { type AppConfig, env } from '../config/env.js';
import { logger } from '../utils/logger.js';

const execFileAsync = promisify(execFile);

export type GitRunner = (
  args: string[],
  cwd: string,
  extraEnv?: NodeJS.ProcessEnv,
) => Promise<{ stdout: string; stderr: string }>;

export interface GitHubSyncConfig {
  githubSyncEnabled: boolean;
  githubToken: string;
  githubRepo: string;
  githubBranch: string;
  githubSyncMode: 'auto' | 'git' | 'api';
  githubGitAuthorName: string;
  githubGitAuthorEmail: string;
  repoRoot?: string;
  fetchFn?: typeof fetch;
  gitRunner?: GitRunner;
}

export interface GitHubSyncRequest {
  filePath: string;
  content: string;
  commitMessage: string;
}

export interface GitHubSyncResult {
  status: 'synced' | 'noop' | 'skipped' | 'error';
  method?: 'git' | 'api';
  commitSha?: string;
  commitUrl?: string;
  branch?: string;
  repo?: string;
  message: string;
}

interface ExecErrorLike {
  code?: number | string;
  stdout?: string;
  stderr?: string;
  message?: string;
}

interface GitHubContentGetResponse {
  sha?: string;
  content?: string;
  encoding?: string;
  message?: string;
}

interface GitHubContentPutResponse {
  commit?: {
    sha?: string;
    html_url?: string;
  };
  message?: string;
}

export function getGitHubSyncConfigFromEnv(config: AppConfig = env): GitHubSyncConfig {
  return {
    githubSyncEnabled: config.githubSyncEnabled,
    githubToken: config.githubToken,
    githubRepo: config.githubRepo,
    githubBranch: config.githubBranch,
    githubSyncMode: config.githubSyncMode,
    githubGitAuthorName: config.githubGitAuthorName,
    githubGitAuthorEmail: config.githubGitAuthorEmail,
  };
}

export function isGitHubSyncEnabled(config: AppConfig = env): boolean {
  return config.githubSyncEnabled;
}

export function parseGitHubRepoFromUrl(remoteUrl: string): string | null {
  const trimmed = remoteUrl.trim();
  if (!trimmed) return null;

  const httpsMatch = trimmed.match(
    /^https?:\/\/(?:[^/@]+@)?github\.com\/([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i,
  );
  if (httpsMatch?.[1]) {
    return httpsMatch[1];
  }

  const sshMatch = trimmed.match(
    /^(?:ssh:\/\/)?git@github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i,
  );
  if (sshMatch?.[1]) {
    return sshMatch[1];
  }

  return null;
}

export function sanitizeSecretText(text: string, token: string): string {
  let out = text;
  if (token) {
    out = out.split(token).join('***');
    const encodedBasic = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
    out = out.split(encodedBasic).join('***');
  }
  out = out.replace(/x-access-token:[^@\s]+@/gi, 'x-access-token:***@');
  out = out.replace(/(authorization:\s*basic\s+)[a-z0-9+/=]+/gi, '$1***');
  out = out.replace(/(basic\s+)[a-z0-9+/=]{16,}/gi, '$1***');
  return out;
}

export function buildGitAuthEnv(token: string): NodeJS.ProcessEnv {
  const baseEnv: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
  };

  if (token) {
    const basicCreds = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
    baseEnv.GIT_CONFIG_COUNT = '1';
    baseEnv.GIT_CONFIG_KEY_0 = 'http.https://github.com/.extraheader';
    baseEnv.GIT_CONFIG_VALUE_0 = `AUTHORIZATION: basic ${basicCreds}`;
  }

  return baseEnv;
}

function resolveRepoRelativePath(repoRoot: string, filePath: string): string {
  const resolvedRoot = path.resolve(repoRoot);
  const resolvedFile = path.resolve(filePath);
  const rel = path.relative(resolvedRoot, resolvedFile);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Tệp ${resolvedFile} nằm ngoài thư mục repo ${resolvedRoot}.`);
  }
  return rel.split(path.sep).join('/');
}

async function runGit(
  args: string[],
  cwd: string,
  extraEnv?: NodeJS.ProcessEnv,
): Promise<{ stdout: string; stderr: string }> {
  const result = await execFileAsync('git', args, {
    cwd,
    env: extraEnv ?? { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024,
  });
  return {
    stdout: String(result.stdout ?? ''),
    stderr: String(result.stderr ?? ''),
  };
}

async function hasLocalGitRepo(
  repoRoot: string,
  gitExec: GitRunner = runGit,
): Promise<boolean> {
  if (!fs.existsSync(path.join(repoRoot, '.git'))) {
    return false;
  }
  try {
    await gitExec(['--version'], repoRoot);
    return true;
  } catch {
    return false;
  }
}

function formatGitError(err: unknown, token: string): string {
  const e = err as ExecErrorLike | undefined;
  const detail = [e?.stderr, e?.stdout, e?.message].filter(Boolean).join(' ').trim();
  const cleaned = sanitizeSecretText(detail || 'Lỗi git không xác định.', token);
  return cleaned.length > 260 ? `${cleaned.slice(0, 257)}...` : cleaned;
}

async function syncViaGitCli(
  req: GitHubSyncRequest,
  cfg: GitHubSyncConfig,
): Promise<GitHubSyncResult> {
  const repoRoot = path.resolve(cfg.repoRoot ?? process.cwd());
  const branch = cfg.githubBranch || 'main';
  const gitExec = cfg.gitRunner ?? runGit;

  if (!(await hasLocalGitRepo(repoRoot, gitExec))) {
    throw new Error('Không tìm thấy thư mục .git hoặc lệnh git trong container.');
  }

  const relPath = resolveRepoRelativePath(repoRoot, req.filePath);

  await gitExec(['add', '--', relPath], repoRoot);

  let hasStagedChanges = false;
  try {
    await gitExec(['diff', '--cached', '--quiet', '--', relPath], repoRoot);
  } catch (err) {
    const execErr = err as ExecErrorLike;
    if (execErr.code === 1) {
      hasStagedChanges = true;
    } else {
      throw err;
    }
  }

  if (!hasStagedChanges) {
    return {
      status: 'noop',
      method: 'git',
      branch,
      message: 'Không có thay đổi mới để commit.',
    };
  }

  await gitExec(
    [
      '-c',
      `user.name=${cfg.githubGitAuthorName}`,
      '-c',
      `user.email=${cfg.githubGitAuthorEmail}`,
      'commit',
      '-m',
      req.commitMessage,
      '--',
      relPath,
    ],
    repoRoot,
  );

  const { stdout: shaOut } = await gitExec(['rev-parse', 'HEAD'], repoRoot);
  const commitSha = shaOut.trim();

  let originUrl = '';
  try {
    const { stdout } = await gitExec(['remote', 'get-url', 'origin'], repoRoot);
    originUrl = stdout.trim();
  } catch {
    // origin might not exist if user only passed GITHUB_REPO
  }

  const parsedRepo = parseGitHubRepoFromUrl(originUrl);
  const repo = cfg.githubRepo || parsedRepo || undefined;
  const pushTarget = cfg.githubToken && repo ? `https://github.com/${repo}.git` : 'origin';
  const authEnv = buildGitAuthEnv(cfg.githubToken);

  try {
    await gitExec(['push', pushTarget, `HEAD:refs/heads/${branch}`], repoRoot, authEnv);
  } catch (pushErr) {
    const errText = formatGitError(pushErr, cfg.githubToken);
    const shouldRetryWithRebase = /non-fast-forward|fetch first|failed to push|rejected/i.test(
      errText,
    );
    if (!shouldRetryWithRebase) {
      throw pushErr;
    }

    try {
      await gitExec(['pull', '--rebase', '--autostash', pushTarget, branch], repoRoot, authEnv);
      await gitExec(['push', pushTarget, `HEAD:refs/heads/${branch}`], repoRoot, authEnv);
    } catch (rebaseErr) {
      await gitExec(['rebase', '--abort'], repoRoot).catch(() => {});
      throw rebaseErr;
    }
  }

  const commitUrl = repo && commitSha ? `https://github.com/${repo}/commit/${commitSha}` : undefined;

  return {
    status: 'synced',
    method: 'git',
    commitSha,
    commitUrl,
    branch,
    repo,
    message: `Đã commit & push ${relPath} lên ${branch}.`,
  };
}

function parseOwnerRepo(repo: string): { owner: string; name: string } {
  const parts = repo.trim().split('/').filter(Boolean);
  if (parts.length !== 2) {
    throw new Error('GITHUB_REPO phải có định dạng owner/repo.');
  }
  return { owner: parts[0]!, name: parts[1]! };
}

async function syncViaGitHubApi(
  req: GitHubSyncRequest,
  cfg: GitHubSyncConfig,
): Promise<GitHubSyncResult> {
  if (!cfg.githubToken) {
    throw new Error('Thiếu GITHUB_TOKEN để đẩy context.md qua GitHub API.');
  }
  if (!cfg.githubRepo) {
    throw new Error('Thiếu GITHUB_REPO (định dạng owner/repo) khi chạy ở chế độ GitHub API.');
  }

  const { owner, name } = parseOwnerRepo(cfg.githubRepo);
  const repoSlug = `${owner}/${name}`;
  const branch = cfg.githubBranch || 'main';
  const repoRoot = path.resolve(cfg.repoRoot ?? process.cwd());
  const relPath = resolveRepoRelativePath(repoRoot, req.filePath);
  const encodedPath = relPath.split('/').map(encodeURIComponent).join('/');
  const fetchImpl = cfg.fetchFn ?? fetch;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${cfg.githubToken}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'Pool-chan-Bot',
  };

  const getRemoteFile = async (): Promise<{ sha: string; content: string } | null> => {
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`;
    const resp = await fetchImpl(url, { method: 'GET', headers });
    if (resp.status === 404) {
      return null;
    }
    const data = (await resp.json().catch(() => ({}))) as GitHubContentGetResponse;
    if (!resp.ok) {
      throw new Error(data.message || `GitHub GET trả về HTTP ${resp.status}`);
    }
    const decoded =
      data.content && data.encoding === 'base64'
        ? Buffer.from(data.content.replace(/\s+/g, ''), 'base64').toString('utf8')
        : '';
    return {
      sha: data.sha ?? '',
      content: decoded,
    };
  };

  const putRemoteFile = async (existingSha?: string): Promise<Response> => {
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/contents/${encodedPath}`;
    const body: Record<string, unknown> = {
      message: req.commitMessage,
      content: Buffer.from(req.content, 'utf8').toString('base64'),
      branch,
      author: {
        name: cfg.githubGitAuthorName,
        email: cfg.githubGitAuthorEmail,
      },
      committer: {
        name: cfg.githubGitAuthorName,
        email: cfg.githubGitAuthorEmail,
      },
    };
    if (existingSha) {
      body.sha = existingSha;
    }
    return fetchImpl(url, {
      method: 'PUT',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  };

  let remote = await getRemoteFile();
  if (remote && remote.content === req.content) {
    return {
      status: 'noop',
      method: 'api',
      branch,
      repo: repoSlug,
      message: 'context.md trên GitHub đã khớp.',
    };
  }

  let putResp = await putRemoteFile(remote?.sha);
  if (putResp.status === 409) {
    remote = await getRemoteFile();
    if (remote && remote.content === req.content) {
      return {
        status: 'noop',
        method: 'api',
        branch,
        repo: repoSlug,
        message: 'context.md trên GitHub đã khớp.',
      };
    }
    putResp = await putRemoteFile(remote?.sha);
  }

  const putData = (await putResp.json().catch(() => ({}))) as GitHubContentPutResponse;
  if (!putResp.ok) {
    throw new Error(putData.message || `GitHub PUT trả về HTTP ${putResp.status}`);
  }

  return {
    status: 'synced',
    method: 'api',
    commitSha: putData.commit?.sha,
    commitUrl: putData.commit?.html_url,
    branch,
    repo: repoSlug,
    message: `Đã commit & push ${relPath} lên ${branch}.`,
  };
}

export class ContextGitHubSyncService {
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly cfg: GitHubSyncConfig = getGitHubSyncConfigFromEnv()) {}

  isEnabled(): boolean {
    return this.cfg.githubSyncEnabled;
  }

  sync(req: GitHubSyncRequest): Promise<GitHubSyncResult> {
    const run = this.queue.then(() => this.performSync(req));
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async performSync(req: GitHubSyncRequest): Promise<GitHubSyncResult> {
    if (!this.cfg.githubSyncEnabled) {
      return {
        status: 'skipped',
        message: 'GitHub sync đang tắt.',
      };
    }

    const repoRoot = path.resolve(this.cfg.repoRoot ?? process.cwd());

    try {
      if (this.cfg.githubSyncMode === 'api') {
        return await syncViaGitHubApi(req, this.cfg);
      }

      if (this.cfg.githubSyncMode === 'git') {
        return await syncViaGitCli(req, this.cfg);
      }

      if (await hasLocalGitRepo(repoRoot, this.cfg.gitRunner ?? runGit)) {
        return await syncViaGitCli(req, this.cfg);
      }

      return await syncViaGitHubApi(req, this.cfg);
    } catch (err) {
      const safeMsg = formatGitError(err, this.cfg.githubToken);
      logger.warn(
        { err: safeMsg, mode: this.cfg.githubSyncMode, branch: this.cfg.githubBranch },
        'Failed to sync context.md to GitHub',
      );
      return {
        status: 'error',
        branch: this.cfg.githubBranch,
        repo: this.cfg.githubRepo || undefined,
        message: safeMsg,
      };
    }
  }
}

let sharedSyncService: ContextGitHubSyncService | null = null;

export function syncContextToGitHub(
  req: GitHubSyncRequest,
  overrideCfg?: GitHubSyncConfig,
): Promise<GitHubSyncResult> {
  if (overrideCfg) {
    return new ContextGitHubSyncService(overrideCfg).sync(req);
  }
  if (!sharedSyncService) {
    sharedSyncService = new ContextGitHubSyncService(getGitHubSyncConfigFromEnv());
  }
  return sharedSyncService.sync(req);
}
