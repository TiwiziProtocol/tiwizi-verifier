// Extracts a vendored source snapshot and proves it is exactly the pinned commit's tree.
//   node scripts/extract-snapshot.mjs <repository name> <destination>
// 1. The archive's SHA-256 must match vendor/<name>/PROVENANCE.json (scripts/verify-vendor.mjs).
// 2. After extraction, every file is hashed into a git tree (in a throwaway index) and the tree id must
//    equal the recorded tree of the pinned commit. This does not depend on tar or git-archive bytes.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const [name, destArg] = process.argv.slice(2);
if (!name || !destArg) throw new Error("usage: extract-snapshot.mjs <name> <destination>");
const dest = resolve(destArg);
execFileSync(process.execPath, [join(root, "scripts/verify-vendor.mjs")], { stdio: "inherit" });
const provenance = JSON.parse(readFileSync(join(root, "vendor", name, "PROVENANCE.json"), "utf8"));
const archive = join(root, "vendor", name, provenance.artifacts[0].file);
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
execFileSync("tar", ["-xf", archive, "-C", dest]);
const gitDir = mkdtempSync(join(tmpdir(), "snapshot-tree-"));
try {
  const env = { ...process.env, GIT_DIR: gitDir, GIT_WORK_TREE: dest, GIT_INDEX_FILE: join(gitDir, "index") };
  execFileSync("git", ["init", "-q", "--bare", gitDir], { env: { ...process.env } });
  execFileSync("git", ["add", "-A", "-f", "."], { cwd: dest, env });
  const tree = execFileSync("git", ["write-tree"], { cwd: dest, env }).toString().trim();
  if (tree !== provenance.source.tree)
    throw new Error(`${name}: extracted tree ${tree} != pinned tree ${provenance.source.tree}`);
  console.log(`${name}: extracted to ${dest}; tree ${tree} = ${provenance.source.repository}@${provenance.source.commit.slice(0, 12)}`);
} finally {
  rmSync(gitDir, { recursive: true, force: true });
}
