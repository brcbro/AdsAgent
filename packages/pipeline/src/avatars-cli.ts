import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "@ai-ads/core";
import { avatarVCandidates, readShortlist, refreshAvatarCatalog } from "./avatar-catalog.js";

/**
 * pnpm avatars              Re-read the HeyGen catalog (public + your own) into data/.
 * pnpm avatars --avatar-v   List the cached stock looks that render on Avatar V (written to data/avatar-v-candidates.csv),
 *                           for picking the shortlist. Run without the flag first when the catalog is old.
 */
async function main() {
  if (process.argv.includes("--avatar-v")) {
    const looks = avatarVCandidates();
    const shortlist = new Set(readShortlist().avatarIds);
    const csv = path.join(REPO_ROOT, "data", "avatar-v-candidates.csv");
    const cell = (v?: string) => `"${(v ?? "").replace(/"/g, '""')}"`;
    fs.writeFileSync(csv, ["avatar_id,name,gender,on_shortlist,preview_image_url",
      ...looks.map((a) => [cell(a.avatar_id), cell(a.avatar_name), cell(a.gender), shortlist.has(a.avatar_id) ? "yes" : "", cell(a.preview_image_url)].join(","))].join("\n"));
    console.log(`${looks.length} stock looks render on Avatar V → ${path.relative(REPO_ROOT, csv)}`);
    for (const a of looks.slice(0, 20)) console.log(`  ${a.avatar_id}  ${a.avatar_name}${shortlist.has(a.avatar_id) ? "  (shortlist)" : ""}`);
    return;
  }
  const { avatars, privateCount, privateError, defaultRepaired, defaultAvatarId } = await refreshAvatarCatalog(count => console.log(`Read ${count} HeyGen v3 presenters…`));
  console.log(`Saved ${avatars.length} public HeyGen avatars → data/avatars.json`);
  console.log(privateError ? `Could not read your own avatars: ${privateError}` : `Saved ${privateCount} of your own HeyGen avatars → data/avatars-private.json`);
  if (defaultRepaired) console.log(`Replaced unavailable default presenter with ${defaultAvatarId}`);
  for (const a of avatars.slice(0, 10)) {
    console.log(`  ${a.avatar_id}  ${a.avatar_name}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
