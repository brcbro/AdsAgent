import { loadMetadata, runProduce, saveMetadata } from "./produce.js";

/**
 * pnpm produce <project-id> [<project-id> ...] [--skip-heygen] [--renderer=ffmpeg]
 *
 * Several ids (hook variants) render one after another in this one process. A failed project is marked
 * as failed and the next one still runs; the exit code is non-zero when any of them failed.
 */
function fail(id: string, err: unknown): void {
  const meta = loadMetadata(id);
  if (meta) {
    meta.status = "error";
    meta.error = err instanceof Error ? err.message : String(err);
    meta.updatedAt = new Date().toISOString();
    saveMetadata(meta);
  }
  console.error(`[${id}] FAILED:`, err instanceof Error ? err.message : err);
}

async function main(): Promise<number> {
  const ids = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  if (!ids.length) {
    console.error("Usage: pnpm produce <project-id> [<project-id> ...] [--skip-heygen] [--renderer=ffmpeg]");
    return 1;
  }
  let failed = 0;
  for (const [i, id] of ids.entries()) {
    if (ids.length > 1) console.log(`[${id}] Video ${i + 1} of ${ids.length}`);
    const meta = loadMetadata(id);
    if (!meta) {
      console.error(`No metadata for video/${id}/metadata.json`);
      failed++;
      continue;
    }
    try {
      await runProduce(meta);
    } catch (err) {
      fail(id, err);
      failed++;
    }
  }
  return failed ? 1 : 0;
}

main().then((code) => process.exit(code)).catch((e) => {
  console.error(e);
  process.exit(1);
});
