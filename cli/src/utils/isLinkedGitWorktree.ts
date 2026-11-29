import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

/**
 * True when `directory` is a linked Git worktree (`.git` is a file pointing at
 * the common object store), not the repository's primary working tree.
 *
 * Cursor `agent --worktree` nested inside an existing linked worktree hangs ACP
 * initialize (see tiann/hapi#1085). HAPI skips `--cursor-worktree` in that case
 * and runs in the given directory instead.
 */
export function isLinkedGitWorktree(directory: string, repository?: string): boolean {
    try {
        const isInside = runGit(['rev-parse', '--is-inside-work-tree'], directory);
        if (isInside !== 'true') {
            return false;
        }

        const gitDir = runGit(['rev-parse', '--git-dir'], directory);
        const gitCommonDir = runGit(['rev-parse', '--git-common-dir'], directory);
        if (!gitDir || !gitCommonDir) {
            return false;
        }

        const sharedDir = normalizePath(gitCommonDir, directory);
        if (normalizePath(gitDir, directory) === sharedDir) return false;
        if (!repository) return true;
        const topLevel = resolveGitWorktreeTopLevel(directory);
        if (!topLevel || topLevel !== normalizePath(resolve(directory), directory)) return false;
        const repositoryCommonDir = runGit(['rev-parse', '--git-common-dir'], repository);
        return Boolean(repositoryCommonDir && sharedDir === normalizePath(repositoryCommonDir, repository));
    } catch {
        return false;
    }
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
