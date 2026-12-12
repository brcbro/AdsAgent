import fs from "node:fs";
import path from "node:path";
import { approvedVideoFile } from "@ai-ads/core";

/**
 * video/approved/ holds only approved renders, under their export names. A small registry (exports.json) records
 * which project each file belongs to, so two projects with the same title never overwrite each other's video,
 * and a project whose approval is withdrawn takes its file back out.
 */
type Registry = Record<string, string>; // export name → project id

function registryPath(dir: string) { return path.join(dir, "exports.json"); }
function read(dir: string): Registry {
  try { return JSON.parse(fs.readFileSync(registryPath(dir), "utf8")) as Registry; } catch { return {}; }
}
function write(dir: string, registry: Registry) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${registryPath(dir)}.tmp`, JSON.stringify(registry, null, 2));
  fs.renameSync(`${registryPath(dir)}.tmp`, registryPath(dir));
}

/** The export name this project's approved file has, if it has one. */
export function approvedExportName(projectId: string, dir = path.dirname(approvedVideoFile("x"))): string | undefined {
  return Object.entries(read(dir)).find(([, id]) => id === projectId)?.[0];
}

/**
 * Copies an approved render to video/approved/<name>.mp4. A name another project already uses gets the project id
 * appended. This project's earlier file under a different name is removed. Returns the file written.
 */
export function publishApproved(projectId: string, renderFile: string, baseName: string, dir = path.dirname(approvedVideoFile("x"))): string {
  const registry = read(dir);
  const taken = (name: string) => (registry[name] && registry[name] !== projectId) ||
    (!registry[name] && fs.existsSync(path.join(dir, `${name}.mp4`)));
  const name = taken(baseName) ? `${baseName}_${projectId}` : baseName;
  for (const [old, id] of Object.entries(registry)) {
    if (id === projectId && old !== name) { fs.rmSync(path.join(dir, `${old}.mp4`), { force: true }); delete registry[old]; }
  }
  const target = path.join(dir, `${name}.mp4`);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(renderFile, `${target}.pending`);
  fs.renameSync(`${target}.pending`, target);
  registry[name] = projectId;
  write(dir, registry);
  return target;
}

/** Takes a project's approved file back out (changes requested after an approval). */
export function withdrawApproved(projectId: string, dir = path.dirname(approvedVideoFile("x"))): void {
  const registry = read(dir);
  let changed = false;
  for (const [name, id] of Object.entries(registry)) {
    if (id !== projectId) continue;
    fs.rmSync(path.join(dir, `${name}.mp4`), { force: true });
    delete registry[name]; changed = true;
  }
  if (changed) write(dir, registry);
}
