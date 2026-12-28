// The repositories a database syncs with (#1839). One mapping and one
// connection for all of them; `issue_sync_maps.repo` names the first one
// and the map's state holds the list, with what the sync knows of each:
// its own cursor, times and error. `issue_links.repo` says which one an
// issue belongs to. A state written before there were several has no list:
// the map's repository with the state's cursor.

export const MAX_SYNC_REPOS = 20;

export type RepoState = {
  repo: string;
  // When it was added: without "existing issues" only later changes count.
  since: number;
  // Set when it was removed before and added again: records made earlier
  // may stand for issues it had, and do not become new ones.
  from?: number;
  cursor?: number;
  lastPull?: number;
  error?: string | null;
};
export type MapState = {
  lastPull?: number;
  lastPush?: number;
  // Of the first repository (as before there were several).
  cursor?: number;
  scanAt?: number;
  error?: string | null;
  pulled?: number;
  pushed?: number;
  conflicts?: number;
  skipped?: number;
  repos?: RepoState[];
  // Removed repositories (lower case) and when.
  gone?: Record<string, number>;
};
// What the browser and the API get of it.
export type PublicMapState = Omit<MapState, "repos" | "gone"> & { repos: { repo: string; lastPull?: number; error?: string | null }[] };

// GitHub, GitLab and Forgejo do not tell names apart by case.
export const sameRepo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function parseMapState(raw: string | null | undefined): MapState {
  try {
    const state: MapState = raw ? JSON.parse(raw) : {};
    return state;
  } catch {
    return {};
  }
}
export function reposOf(map: { repo: string; state: string; created_at: number }): RepoState[] {
  const state = parseMapState(map.state);
  if (Array.isArray(state.repos) && state.repos.length) return state.repos;
  return [{ repo: map.repo, since: map.created_at, cursor: state.cursor, lastPull: state.lastPull, error: state.error }];
}
export const repoNames = (map: { repo: string; state: string }) => reposOf({ ...map, created_at: 0 }).map((r) => r.repo);
export function publicMapState(map: { repo: string; state: string }): PublicMapState {
  const { repos: _repos, gone: _gone, ...state } = parseMapState(map.state);
  return { ...state, repos: reposOf({ ...map, created_at: 0 }).map(({ repo, lastPull, error }) => ({ repo, lastPull, error: error || null })) };
}

// The option of the "Repository" property for a repository: its name, or
// the end of a longer one (an option has 100 characters at most).
export const repositoryOption = (repo: string) => (repo.length > 100 ? `…${repo.slice(-99)}` : repo);
export const optionOf = (options: readonly string[] | undefined, repo: string) => options?.find((o) => sameRepo(o, repositoryOption(repo)));
export function withRepositoryOptions(options: readonly string[] | undefined, repos: readonly string[]) {
  const next = [...(options || [])];
  for (const repo of repos) if (!optionOf(next, repo)) next.push(repositoryOption(repo));
  return next;
}
