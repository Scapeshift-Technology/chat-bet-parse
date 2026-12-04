# Release publishes the packed tarball, not a rebuild

Date: 2026-12-02. Status: accepted. Amended 2026-12-04 (Node 24 build and publish).

## Context

`release.yml` uploaded `dist/` from the tested job, then the release job ran a bare
`npm publish`. That is a directory publish, so npm ran `prepublishOnly`
(build + test + lint) on the release runner: the uploaded artifact was overwritten
by a fresh rebuild, repository and devDependency code ran with `NPM_TOKEN` in the
environment (undoing the `--ignore-scripts` install hardening at the step that holds
the token), and the GitHub Release was created before `npm publish`, so a publish
failure left a GitHub Release with no npm package.

## Decision

The release pipeline is `test -> build -> publish -> github-release`:

- `build` sets the version from the tag, builds, runs `npm pack --ignore-scripts` once,
  and exports the tarball's file name and sha256 as job outputs.
- `publish` checks out nothing and installs nothing. It downloads the tarball from
  the same run, verifies its sha256 against the `build` output, and runs
  `npm publish <tarball> --provenance --ignore-scripts`. It is the only job with
  `NPM_TOKEN`, and its only permission is `id-token: write` (for provenance).
- `github-release` runs only after npm accepted the package.
- The workflow default is `permissions: {}`; each job grants its own.

`prepublishOnly` stays in `package.json` as the guard for a local `npm publish`. npm runs
lifecycle scripts only for directory publishes, so the CI tarball publish never triggers it.

## Consequences

- The bytes npm serves are the bytes CI packed, with a provenance attestation tying them
  to this repository and workflow run.
- The release matrix no longer builds on Node 18; like `ci.yml`, it tests on 18, 20, 22 and 24
  and builds once on 24. `publish` also runs on 24 (npm 11), which still supports
  `npm publish --provenance`. (Amended 2026-12-04: build and publish moved off Node 20,
  end of life since 2026-04-30; 24.x added to both test matrices.)
- If the GitHub Release step fails after a successful publish, re-running the failed
  job creates it without republishing.
- Not adopted yet: npm trusted publishing (OIDC instead of a long-lived `NPM_TOKEN`). The
  runner needs npm >= 11.5.1, which current Node 24.x releases bundle; what remains is the owner's follow-up
  of adding a trusted-publisher entry for this repository and workflow on npmjs.com, after
  which `NPM_TOKEN` can be dropped.
