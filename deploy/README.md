# Reel for Unraid Community Applications

**Public beta · 0.4.0.** [Install the published image](../README.md#install-the-published-image) on an x86-64 server. The Community Applications template uses `latest`.

## Listing details

| Field | Value |
| --- | --- |
| Public GitHub repository | [wranglatang/Reel](https://github.com/wranglatang/Reel) |
| Catalogue template | [Published XML](https://raw.githubusercontent.com/wranglatang/UNRAID-Launcher/main/deploy/reel.xml) · [Manual import](../README.md#import-the-template-manually) · [Local copy](reel.xml) |
| Catalogue profile | [UNRAID-Launcher/ca_profile.xml](https://github.com/wranglatang/UNRAID-Launcher/blob/main/ca_profile.xml) |
| Licence and support | [MIT](../LICENSE) · [GitHub Issues](https://github.com/wranglatang/Reel/issues) |
| Image and platform | `ghcr.io/wranglatang/reel:latest` · `linux/amd64` |
| Network | Bridge, TCP 8796 for dashboard, MCP and REST |
| Data | `/mnt/user/appdata/reel` → `/config`, writable by 99:100 |
| First launch | In the container console, run `cat /config/admin-setup.txt`. Use the code in **Settings**, then set credentials under **Access**. |

The install form needs only a host port and appdata directory. Enter keys inside Reel. Keep the dashboard private. Never submit an exported server template, a configuration file or personal screenshots. An existing installation with a [separate MCP port](../docs/agents.md#separate-mcp-access) needs its custom bind addresses and mappings preserved when switching images.

## Automated maintenance

Dependabot checks npm, Docker and GitHub Actions weekly. Review the update pull requests and merge them after testing. GitHub security updates are enabled separately. The Dockerfile pins the Node 24 Alpine manifest so base image changes are reviewable.

Pushes to main, pull requests and the weekly schedule run Node 24 and 26 tests, the frontend build, XML checks, an npm audit, a source secret scan, Docker startup and persistence tests, container scanning and CodeQL for JavaScript and workflow files. The default checks do not publish images or change installed containers.

## Release checklist

1. Review the [acceptance checks](../docs/plan.md#3-acceptance-checks), including an upgrade and restore on separate appdata. Verify the screenshots contain fictional data. Confirm the [GitHub checks](https://github.com/wranglatang/Reel/actions) have passed for the release commit.
2. When ready to publish, create a Git tag matching the package version, such as `v0.4.0`, at the tip of `main`. Run **Actions → Publish container → Run workflow** on `main` with that tag. The manual workflow checks the tag, builds and tests the x86-64 image, scans it and pushes the version and `latest` to GHCR.
3. For the first release, check that the GHCR package is public. Pull both tags without credentials from a clean test host. Confirm that the version and `latest` have the same image ID.

   ```sh
   docker_config=$(mktemp -d)
   docker --config "$docker_config" pull ghcr.io/wranglatang/reel:0.4.0
   docker --config "$docker_config" pull ghcr.io/wranglatang/reel:latest
   test "$(docker image inspect -f '{{.Id}}' ghcr.io/wranglatang/reel:0.4.0)" = \
     "$(docker image inspect -f '{{.Id}}' ghcr.io/wranglatang/reel:latest)"
   ```

4. Verify the [package page](https://github.com/wranglatang/Reel/pkgs/container/reel), install from the template using a private port and an empty test directory, set a password, and check the WebUI, a test connection and persistence after recreation. Update the README to reflect the verified registry status.
5. For XML changes, copy the tested [reel.xml](reel.xml) to `deploy/reel.xml` in [UNRAID-Launcher](https://github.com/wranglatang/UNRAID-Launcher). Review the diff and required checks before merging. Keep the `TemplateURL` pointed at the approved repository. [Unraid picks up new Docker templates](https://ca.unraid.net/submit/help/builders) from that repository. Avoid a duplicate submission of Reel.
6. Review the [Community Apps status report](https://github.com/wranglatang/UNRAID-Launcher/issues/23) and the [maintainer dashboard](https://ca.unraid.net/submissions/repository?url=https%3A%2F%2Fgithub.com%2Fwranglatang%2FUNRAID-Launcher) for findings. Verify a fresh install from the Apps tab before advertising catalogue availability.

## Local checks

Run `npm ci`, `npm test`, `npm run build`, `npm audit --audit-level=high` and `python3 scripts/check-unraid.py` from the repository root. On a Docker host, run `docker compose config --quiet`, `docker build -t reel:check .` and `bash scripts/smoke-container.sh reel:check`. The smoke test creates and removes a disposable volume. It never mounts the production data directory.

The [submission requirements](https://ca.unraid.net/submit/help), [XML field reference](https://ca.unraid.net/submit/help/xml-field-reference) and portal checks cover the official validation process.
