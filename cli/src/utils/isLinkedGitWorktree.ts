import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

export const CURSOR_BRANCH_WORKTREE_ENV = 'HAPI_CURSOR_BRANCH_WORKTREE';

/**
 * True when `directory` is a linked Git worktree (`.git` is a file pointing at
 * the common object store), not the repository's primary working tree.
 *
 * Cursor `agent --worktree` nested inside an existing linked worktree hangs ACP
 * initialize (see tiann/hapi#1085). HAPI skips `--cursor-worktree` in that case
 * and runs in the given directory instead.
 */
export function isLinkedGitWorktree(directory: string, repository?: string): boolean {
    return readLinkedGitWorktree(directory, repository) !== null;
}

export function getCursorWorktreeBinding(directory: string, repository: string): string | null {
    const git = readLinkedGitWorktree(directory, repository);
    if (!git) return null;
    const registered = runGit(['worktree', 'list', '--porcelain', '-z'], repository);
    const target = normalizePath(directory, process.cwd());
    if (!registered?.split('\0').some(line =>
        line.startsWith('worktree ') && normalizePath(line.slice('worktree '.length), repository) === target
    )) return null;
    try {
        const identify = (path: string) => {
            const stat = statSync(path, { bigint: true });
            return [path, String(stat.dev), String(stat.ino), String(stat.birthtimeNs)];
        };
        return createHash('sha256').update(JSON.stringify([identify(target), identify(git.gitDir), identify(git.commonDir)])).digest('hex');
    } catch {
        return null;
    }
}

function readLinkedGitWorktree(directory: string, repository?: string): { gitDir: string; commonDir: string } | null {
    const isInside = runGit(['rev-parse', '--is-inside-work-tree'], directory);
    if (isInside !== 'true') return null;
    const gitPath = runGit(['rev-parse', '--git-dir'], directory);
    const commonPath = runGit(['rev-parse', '--git-common-dir'], directory);
    if (!gitPath || !commonPath) return null;

    const gitDir = normalizePath(gitPath, directory);
    const commonDir = normalizePath(commonPath, directory);
    if (gitDir === commonDir) return null;
    if (repository) {
        const topLevel = resolveGitWorktreeTopLevel(directory);
        const repositoryCommon = runGit(['rev-parse', '--git-common-dir'], repository);
        if (!topLevel || topLevel !== normalizePath(directory, process.cwd())
            || !repositoryCommon || commonDir !== normalizePath(repositoryCommon, repository)) return null;
    }
    return { gitDir, commonDir };
}

export function resolveGitWorktreeTopLevel(directory: string): string | null {
    const topLevel = runGit(['rev-parse', '--show-toplevel'], directory);
    return topLevel ? normalizePath(topLevel, directory) : null;
}

function runGit(args: string[], cwd: string): string | null {
    try {
        const output = execFileSync('git', args, {
            cwd,
            encoding: 'utf8',
            timeout: 2_000,
            stdio: ['ignore', 'pipe', 'ignore']
        }).trim();
        return output.length > 0 ? output : null;
    } catch {
        return null;
    }
}

function normalizePath(rawPath: string, cwd: string): string {
    const resolved = isAbsolute(rawPath) ? rawPath : resolve(cwd, rawPath);
    try {
        return realpathSync(resolved);
    } catch {
        return resolved;
    }
}
