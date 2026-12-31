<p align="center"><img src="public/reel.png" alt="Reel" width="84"></p>

# Reel

A private viewing history, media catalogue and request tracker for Unraid. Reel reads your existing services, reconciles overlapping playback evidence and offers a small dashboard plus read-only MCP and REST access for agents.

**Developer preview · 0.3.1** · Build from source during testing. The Community Applications listing and registry image are drafts.

![Reel overview with fictional sample data](docs/overview.png)

## Try it

For a local demo with [original sample artwork](docs/artwork.md), use Git and Node.js 24.14 or later.

```sh
git clone https://github.com/wranglatang/Reel.git
cd Reel
npm ci
npm test
npm run build
npm run demo
```

Visit [the demo](http://127.0.0.1:8797/). It uses an in-memory database and a demo-only bearer token of `demo`. Stopping the process discards its data. For a local installation use `npm start`, which writes to `./data` and listens on loopback port 8796.

## Viewer and agent tools

Use **Rows** to choose 25, 50, 100, 250 or **All** in each table. Recent activity also offers an eight-row preview. Click a column heading to sort every matching row and click it again to reverse the order. In Viewers, **Watched** and **Plays** sort independently. On narrow screens the **Sort** menu includes any hidden columns.

Each browser remembers page size and sort order separately for each table. Changing a filter or sort resets the page. **All** keeps the full list on one scrollable page. For long tables Reel renders rows near the screen as you scroll. Use Reel’s search to find titles across the full list, since the browser’s Find command only sees rendered rows.

Open [**Viewers**](docs/viewers.png) to see people with plays or requests in a date range. Choose a name to compare recorded time, completed watches, repeat requests and individual titles. An account with requests alone is included. Configure aliases in **Settings → Matching** for separate accounts that belong to the same person.

**Requests → Available · no watch** shows current approved or completed requests where Seerr reports the requested edition available and Reel has no subsequent watch evidence for the requester. Check availability, aliases and coverage before drawing conclusions.

**Agent API** provides the Streamable HTTP endpoint at `/mcp` and the REST base URL at `/api/v1`. Both use the same bearer token. The [agent guide](docs/agents.md) covers setup, all eight tools and example questions. Connecting an agent is optional. Reel itself sends no data to a model provider.

## Run on Unraid

1. Copy this source tree to a build directory on the server. Keep runtime data separate. From the build directory, create the data folder and start the container.

   ```sh
   install -d -m 700 -o 99 -g 100 /mnt/user/appdata/reel
   docker compose up -d --build
   ```

   If Compose is unavailable, use Docker directly. The example publishes on all host addresses. For a private test, prefix the host port with a trusted bind IP such as `192.168.1.10:8796:8796` using your own server address.

   ```sh
   docker build -t reel:local .
   docker run -d --name reel --restart unless-stopped \
     --user 99:100 --read-only --tmpfs=/tmp:rw,noexec,nosuid,size=64m \
     --cap-drop=ALL --security-opt=no-new-privileges:true \
     -p 8796:8796 -v /mnt/user/appdata/reel:/config reel:local
   ```

2. Open the dashboard on port 8796 and select **Settings**. For first-time setup, copy the one-time code from `/mnt/user/appdata/reel/admin-setup.txt` and choose an administrator password. You can also read it in the Unraid container console with `cat /config/admin-setup.txt`. Keep this code private. It becomes invalid when you set the password.
3. Under **Services**, choose a connection or add an instance. Set the base URL as reachable from inside Docker, including any proxy base path, enter the key and select **Active**. Use **Test connection** before saving. In **Connections**, follow the initial import. Large libraries can take several minutes. Failed imports retain their prior data.
4. Use **Library** to find a movie or series and open its detail sheet. Review **Requests** for repeat requests and missing watch evidence. The **Agent API** page lists query examples.

Reel uses SQLite in WAL mode. Mount local persistent storage supporting SQLite file locks. Keep the appdata folder private. Do not run multiple Reel writers against the same database. Keep temporary storage writable when using a read-only root filesystem.

## Configuration

[**Settings**](docs/settings.png) saves to `config.json`. Changes apply immediately. While an import is running you can edit a form and save once the import finishes. Reel saves one previous version in `config.previous.json`. Both files may contain secrets. The GUI omits existing keys and passwords and requires the key again when changing a service URL. Saving a new or changed connection starts its import. Editing the file manually still works, followed by a restart. No application environment variables, media mounts or Docker socket are required.

- **Services** manages URLs, keys, enabled state, Plex pairing and per-server playback tracking. Use **History only** for an imported Tautulli instance when retiring it. That retains its history without contacting it again. You can forget its saved key. Any previous file and backups may still contain that key.
- **Playback & sync** sets the intervals for playback checks and scheduled imports.
- **Matching** links account names and unresolved Jellyfin activity to known Reel titles. This step is optional. Reel requests individual movies even when Jellyfin groups them into collections. A historical playback ID may no longer be present in the current library. Where a stored label is ambiguous, compare the title and year or leave it unresolved. Changes rebuild the view from the journal and never change Jellyfin metadata.
- **Access** manages the optional dashboard password, separate settings password and read-only agent token. A newly generated agent token appears once and revokes the old one. Port and allowed hosts remain deployment settings in the file.

The first use creates the file from [the example](config.example.json). The table below is the reference for manual configuration.

| Field | Meaning |
| --- | --- |
| `services` | An array of connectors with a unique, persistent lowercase `id`, display `name`, `type`, `url`, `apiKey` and optional `enabled`. Use letters, digits and hyphens in IDs. |
| `pollSeconds` | Interval for active Plex, Jellyfin and opt-in Emby sessions, default 20 and range 10–120. Set `monitor` to false on an individual connection to skip tracking. |
| `syncMinutes` | Interval between imports, default 60 and minimum 5. The first import and daily history refresh read all available pages. Incremental event pulls overlap by two days. Inventory, per-user state and requests refresh in full. |
| `agentToken` | Secret bearer token with at least 24 characters. Empty disables MCP and the REST API. The generated first-run file already contains a random token. |
| `dashboardPassword` | Optional HTTP Basic password for user `reel`. Empty allows dashboard access to anyone who can reach it. Use HTTPS or an encrypted private network. |
| `allowedHosts` | Optional list of accepted HTTP hostnames or IPv4 addresses without ports, for example `["reel.example.net","127.0.0.1"]`. This validates the Host header. Network access still needs to be restricted. |
| `port` | Internal listening port. Keep 8796 inside Docker and change only the host mapping when possible. |
| `aliases` | Map account names to a common display name, for example `{"jellyfin:alex-j":"Alex","seerr:alex-j":"Alex","plex:alex-p":"Alex","tautulli:alex-p":"Alex"}`. Keys can also be unqualified. Names match case-insensitively by default. |
| `itemMatches` | Object mapping an unresolved Jellyfin key on **Connections** to a verified Reel ID from a title detail sheet. For example `{"jellyfin:olditemid":"movie:tmdb:23"}`. This rebuilds the derived view without modifying Jellyfin. |

Duplicate any service entry to add a separate 4K, standard, kids or other instance. Give each a distinct ID and name. Do not recycle an ID for another server. Disabling a source hides its rows and keeps them on disk for later use.

| Type | Read operations and limits |
| --- | --- |
| `plex` | [Plex libraries, accounts and session history](https://developer.plex.tv/pms/). Use a server token with access to the relevant libraries and history. Set `history` and `monitor` to false for catalogue-only mode. |
| `tautulli` | [Tautulli grouped history, individual segments and users](https://docs.tautulli.com/api-reference). Set `plex` to the paired Plex service ID. Requires API-key header support in Tautulli 2.18 or newer. |
| `jellyfin` | Movies, shows, episodes, per-user states and playback entries from the activity log, using a Jellyfin API key. Set `activity` to false if that endpoint is inaccessible. Only the entries still exposed by the server can be recovered. |
| `emby` | [Emby library and per-user states](https://dev.emby.media/doc/restapi/Browsing-the-Library.html). Include the appropriate base path, commonly `/emby`. Set `monitor` to true to opt into [live session recording](https://dev.emby.media/reference/RestAPI/SessionsService/getSessions.html). The preview has been tested with simulated Emby responses only. |
| `seerr` | [Requests from Seerr](https://docs.seerr.dev/api/get-all-requests/) and cached title metadata. Configure compatible Overseerr or Jellyseerr versions with this same type. Set `details` to false to skip metadata lookups. Full request access is needed. |
| `radarr`, `sonarr` | [Radarr](https://radarr.video/docs/api/) and [Sonarr](https://sonarr.tv/docs/api/) v3 inventory, availability, quality and historical changes. Download activity alone does not establish who requested or watched something. |

## Moving on from Tautulli

Reel checks Plex and Jellyfin directly for active video sessions. **Overview** shows Now Playing while a stream is active. **Connections** reports check health and compares direct Plex capture with the paired Tautulli history. See the [transition plan](docs/plan.md) before switching over.

## Interpreting activity

A **play** is a reconciled session. It can be partial. A **watched** session has a Plex history mark, a positive Tautulli completion report or a corroborating played state. Manually marked items and sync tools can affect these results. Recorded time uses reported durations where available and otherwise may include estimates from direct polling. Estimated durations are marked with ≈ in Watch history. It omits unknown durations, including plain Jellyfin activity-log entries. Hover over the metric for coverage.

Reel retains a normalised source journal keyed by service, record type and source ID. A refresh updates the current record for each key. It preserves historical sessions, segments, requests and changes, plus the last known state of items that leave a catalogue. This is a media history import. It does not copy videos, upstream databases, account credentials into the journal, IP addresses or stream logs. Missing history, overwritten user states and unknown identities cannot be reconstructed with certainty.

See [the matching and agent guide](docs/agents.md) for the rules, limits and sample queries. No endpoint edits an upstream service or removes media.

## Operations and privacy

- The dashboard and its data routes share the same access policy. The agent token protects `/api/v1` and `/mcp`. The dashboard has its own access settings. Keep the service private or use an authenticated proxy. The API keys may have wider privileges in their source apps. Prefer dedicated credentials and restrict filesystem and backup access.
- Settings use a separate eight-hour session and a salted password verifier in `admin.json`. Use **Lock** on shared devices. A restart ends settings sessions. To recover a lost settings password, stop Reel, move `admin.json` out of the data folder to secure storage and start Reel. The new setup code is readable only from appdata. Never share it or the contents of a config file. Use an encrypted trusted network or HTTPS with a proxy that preserves the Host header.
- Preserve `config.json`, `admin.json` and `reel.sqlite`. To take a cold backup, stop the container, copy the entire appdata directory including any WAL files, then start the container. Restore with Reel stopped and ownership set to UID 99 and GID 100. Treat the backup as sensitive.
- Use **Connections → Full import** after restoring an upstream backup or correcting an import. Re-running imports upserts stable source IDs. `docker logs reel` shows counts and service errors. For an aggregate report run `node scripts/audit.js /path/to/appdata` on a host with Node installed, preferably while Reel is stopped.
- Use `npm test` and `npm run build` before redeploying. After an import finishes, run `docker exec -i reel node --input-type=module - < scripts/verify-agent.js` from the source tree on the Docker host. It checks MCP and REST against one stable snapshot and prints aggregate counts. It needs agent access enabled and loopback allowed. See [the preview and release plan](docs/plan.md).
