// Keep shipped releases in this list and keep their exact npm aliases in
// the root lockfile. Existing game packages import these immutable URLs.
export const ENGINE_RELEASES = [
  {
    name: "three",
    version: "0.187.0",
    alias: "three-0-187-0",
    entry: "three.module.js",
    files: {
      "three.module.js": "build/three.module.js",
      "three.core.js": "build/three.core.js",
      "LICENSE.txt": "LICENSE",
    },
  },
  {
    name: "rapier",
    version: "0.21.0",
    alias: "rapier-0-21-0",
    entry: "rapier.js",
    files: {
      "rapier.js": "dist/rapier.mjs",
      "LICENSE.txt": "LICENSE",
    },
  },
];

export function engineUrl(name, version) {
  const release = ENGINE_RELEASES.find(
    (engine) => engine.name === name && engine.version === version,
  );
  if (!release)
    throw new Error(`Unknown dingn engine version: ${name}@${version}`);
  return `/sdk/engines/${name}/${version}/${release.entry}`;
}
