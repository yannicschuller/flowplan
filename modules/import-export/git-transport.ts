// The Git transport both Git exports share: prepare a working copy from
// its remote and commit + push what changed. Cut out of git-export.ts so
// the space export (space-git-export.ts) takes these — and only these —
// from here, without the import-changes machinery of git-export.ts.
import { existsSync, mkdirSync, rmSync } from "node:fs";
import * as fs from "node:fs";
import { resolve } from "node:path";
import git from "isomorphic-git";
import { z } from "zod";
import http from "isomorphic-git/http/node";
import type { HttpClient } from "isomorphic-git";

const author = () => ({ name: process.env.EXPORT_GIT_AUTHOR || "Flowplan", email: process.env.EXPORT_GIT_EMAIL || "flowplan@localhost" });

// Where a working copy lives and how it reaches its remote. The instance
// export uses <data>/git-export with the default transport, the export of
// a space (modules/import-export/space-git-export.ts) a folder of its own and a transport
// that refuses internal addresses.
export type GitTarget = { dir: string; url: string; branch: string; username: string; token: string; http?: HttpClient };

export function gitErrorMessage(error: Error["cause"]) {
  if (error == null) throw new TypeError(`Cannot read properties of ${error} (reading 'message')`);
  if (z.util.isObject(error)) return error.message;
  return (Array.isArray(error) || error instanceof Function) && "message" in error ? error.message : undefined;
}

// Brings the working copy to the state of the remote branch.
export async function prepareRepo(target: GitTarget) {
  const dir = target.dir;
  const options = { fs, http: target.http || http, dir, onAuth: () => ({ username: target.username, password: target.token }) };
  if (!existsSync(resolve(dir, ".git"))) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    await git.init({ fs, dir, defaultBranch: target.branch });
    await git.addRemote({ fs, dir, remote: "origin", url: target.url });
  } else await git.setConfig({ fs, dir, path: "remote.origin.url", value: target.url });
  let remote: string | null = null;
  try {
    await git.fetch({ ...options, remote: "origin", ref: target.branch, singleBranch: true, tags: false });
    remote = await git.resolveRef({ fs, dir, ref: `refs/remotes/origin/${target.branch}` });
  } catch (error) {
    // An empty repository has no branch yet: the first push creates it.
    if (!/NotFoundError|Could not find|couldn't find|ref/i.test(String(gitErrorMessage(error) || error))) throw error;
  }
  if (remote) {
    await git.writeRef({ fs, dir, ref: `refs/heads/${target.branch}`, value: remote, force: true });
    await git.checkout({ fs, dir, ref: target.branch, force: true });
  }
  return { options, remote };
}

// Stages everything that changed in the working copy, deletions included,
// and pushes one commit – only when something changed, or with `always`
// (the first export into an empty repository).
export async function commitAndPush(target: GitTarget, options: Awaited<ReturnType<typeof prepareRepo>>["options"], at: number, always = false) {
  const status = await git.statusMatrix({ fs, dir: target.dir });
  let changes = 0;
  for (const [file, head, workdir, stage] of status) {
    if (head === 1 && workdir === 1 && stage === 1) continue;
    if (workdir === 0) await git.remove({ fs, dir: target.dir, filepath: file });
    else await git.add({ fs, dir: target.dir, filepath: file });
    changes++;
  }
  if (!changes && !always) return { commit: null, changes };
  const commit = await git.commit({
    fs,
    dir: target.dir,
    author: author(),
    message: `Flowplan export ${new Date(at).toISOString().slice(0, 16).replace("T", " ")}`,
  });
  await git.push({ ...options, remote: "origin", ref: target.branch, remoteRef: target.branch });
  return { commit, changes };
}
