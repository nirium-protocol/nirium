# Releasing the npm packages

`nirium`, `nirium-cli` and `nirium-mcp` are published by
[`npm-publish.yml`](./.github/workflows/npm-publish.yml) when a GitHub release is
published. Nobody needs an npm token, and npm records the
[provenance](https://docs.npmjs.com/generating-provenance-statements): the commit and
the workflow run that built each version.

| Tag | Package |
|---|---|
| `nirium@<version>` | `packages/sdk` |
| `nirium-cli@<version>` | `packages/cli` |
| `nirium-mcp@<version>` | `packages/mcp` |

Releases with any other tag, such as `nirium-python@...`, are ignored.

## Release a version

If more than one package changed, release `nirium` first: `nirium-cli` installs it from npm.

1. Merge a PR to `main` that sets the version in the package's `package.json`,
   `package-lock.json` and `CHANGELOG.md`. For `nirium-mcp`, also in `server.json`.
2. Rehearse it with a prerelease tag on that commit:

   ```bash
   gh release create nirium-cli@4.3.4-rc.1 --target <commit> --prerelease --title "nirium-cli 4.3.4 rehearsal" --notes "Dry run"
   ```

   The run installs, builds, tests and packs the package, and stops before the upload.
   It warns if npm does not accept the trusted publisher.
3. Create the release. This publishes to npm:

   ```bash
   gh release create nirium-cli@4.3.4 --target <commit> --title "nirium-cli 4.3.4" --notes "..."
   ```

4. Check the provenance. This prints an `attestations` block with a `provenance` entry:

   ```bash
   npm view nirium-cli@4.3.4 dist --json
   ```

The run stops before publishing if the tag and `package.json` disagree, if the commit is
not on `main`, if a test fails, or if npm already has that version.

If a run fails for a reason outside the code, re-run it from the Actions tab. If the code
has to change, release a new version: npm never accepts the same version twice.

Do not run `npm publish` by hand. That version would have no provenance, and its GitHub
release would fail because npm already has it.

## Set up npm (once per package, by an owner of the npm packages)

1. In this repository, open **Settings > Environments**, create the `npm` environment and
   add required reviewers. Without them, anyone who can create a release can publish.
   Rehearsals ask for the approval too.
2. On npmjs.com, open the package's **Settings** and add a trusted publisher for GitHub
   Actions. Do this after `npm-publish.yml` is on `main`, and on a day with a release
   ready: npm deletes a new trusted publisher that has no successful publish within 2 days.
   npm does not check these values when you save them, and they are case-sensitive:

   | Field | Value |
   |---|---|
   | Organization or user | `nirium-protocol` |
   | Repository | `nirium` |
   | Workflow filename | `npm-publish.yml` |
   | Environment name | `npm` |
   | Allowed actions | also allow `npm publish` (new publishers only allow `npm stage publish`) |

3. After the first release works, set **Publishing access** on npmjs.com to "Require
   two-factor authentication and disallow tokens", and revoke the old tokens.

See npm's [trusted publishing guide](https://docs.npmjs.com/trusted-publishers).
