// What the Windows installer reuses: the release source, the verified download pieces and the version pointers.
export { githubReleaseSource, sha256File, type LatestRelease, type ReleaseSource } from "./github.js";
export { readReleaseRepo } from "./machine.js";
export { readManifest } from "./manifest.js";
export { readPointer, writePointer } from "./pointer.js";
export { tarExtract, type Extract } from "./extract.js";
export { VERIFIED_FILE } from "./updater.js";
