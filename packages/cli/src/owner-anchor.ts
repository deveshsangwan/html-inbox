import { lstat } from "node:fs/promises";
import path from "node:path";

/** The directory a managed inbox was enrolled in, as its ledger and runtime records save it. */
export interface OwnerAnchor {
  home: string;
  dev: number;
  ino: number;
}

/**
 * Names the anchor fields that no longer prove the original home, or none when it is proven.
 * The system assigns device numbers while mounting, so a restart can change them. The saved
 * path and inode still identify the directory, except at a mount root, where volumes reuse
 * the same inode and only the device number tells two of them apart.
 */
export async function findAnchorChanges(saved: OwnerAnchor, current: OwnerAnchor): Promise<(keyof OwnerAnchor)[]> {
  const changed = (["home", "dev", "ino"] as const).filter((field) => saved[field] !== current[field]);
  const isOnlyRenumbered = changed.length === 1 && changed[0] === "dev";

  return isOnlyRenumbered && !await isMountRoot(current) ? [] : changed;
}

async function isMountRoot(anchor: OwnerAnchor): Promise<boolean> {
  const parent = await lstat(path.dirname(anchor.home));
  return parent.dev !== anchor.dev || parent.ino === anchor.ino;
}
