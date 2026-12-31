# Configuration

[**Settings**](settings.png) saves to `config.json`. Changes apply immediately. While an import is running you can edit a form and save once the import finishes. Reel saves one previous version in `config.previous.json`. Both files may contain secrets. The GUI omits existing keys and passwords and requires the key again when changing a service URL. Saving a new or changed connection starts its import. Editing the file manually still works, followed by a restart. No application environment variables, media mounts or Docker socket are required.

- **Services** manages URLs, keys, enabled state, Plex pairing and per-server playback tracking. Use **History only** for an imported Tautulli instance when retiring it. That retains its history without contacting it again. You can forget its saved key. Any previous file and backups may still contain that key.
- **Playback & sync** sets the intervals for playback checks and scheduled imports.
- **Matching** links account names and unresolved Jellyfin activity to known Reel titles. This step is optional. Reel requests individual movies even when Jellyfin groups them into collections. A historical playback ID may no longer be present in the current library. Where a stored label is ambiguous, compare the title and year or leave it unresolved. Changes rebuild the view from the journal and never change Jellyfin metadata.
- **Access** manages the optional dashboard password, separate settings password and read-only agent token. A newly generated agent token appears once and revokes the old one. Ports and allowed hosts remain deployment settings in the file.

The first start creates the file from [the example](../config.example.json). The table below is the reference for manual configuration.

| Field | Meaning |
| --- | --- |
| `services` | An array of connectors with a unique, persistent lowercase `id`, display `name`, `type`, `url`, `apiKey` and optional `enabled`. Use letters, digits and hyphens in IDs. |
| `pollSeconds` | Interval for active Plex, Jellyfin and opt-in Emby sessions, default 20 and range 10–120. Set `monitor` to false on an individual connection to skip tracking. |
| `syncMinutes` | Interval between imports, default 60 and minimum 5. The first import and daily history refresh read all available pages. Incremental event pulls overlap by two days. Inventory, per-user state and requests refresh in full. |
| `agentToken` | Secret bearer token with at least 24 characters. Empty disables MCP and the REST API. The generated first-run file already contains a random token. |
| `dashboardPassword` | Optional HTTP Basic password for user `reel`. Empty allows dashboard access to anyone who can reach it. Use HTTPS or an encrypted private network. |
| `allowedHosts` | Optional list of accepted HTTP hostnames or IPv4 addresses without ports, for example `["reel.example.net","127.0.0.1"]`. This validates the Host header. Network access still needs to be restricted. |
| `port` | Internal listening port. Keep 8796 inside Docker and change only the host mapping when possible. |
| `mcpPort` | Optional second port that accepts only authenticated `/mcp` requests. Omit it to keep the default single listener. See [separate MCP access](agents.md#separate-mcp-access). |
| `aliases` | Map account names to a common display name, for example `{"jellyfin:alex-j":"Alex","seerr:alex-j":"Alex","plex:alex-p":"Alex","tautulli:alex-p":"Alex"}`. Keys can also be unqualified. Names match case-insensitively by default. |
| `itemMatches` | Object mapping an unresolved Jellyfin key on **Connections** to a verified Reel ID from a title detail sheet. For example `{"jellyfin:olditemid":"movie:tmdb:23"}`. This rebuilds the derived view without modifying Jellyfin. |

Duplicate any service entry to add a separate 4K, standard, kids or other instance. Give each a distinct ID and name. Do not recycle an ID for another server. Disabling a source hides its rows and keeps them on disk for later use.

| Type | Read operations and limits |
| --- | --- |
| `plex` | [Plex libraries, accounts and session history](https://developer.plex.tv/pms/). Use a server token with access to the relevant libraries and history. Set `history` and `monitor` to false for catalogue-only mode. |
| `tautulli` | [Tautulli grouped history, individual segments and users](https://docs.tautulli.com/api-reference). Set `plex` to the paired Plex service ID. The server must accept the API key in the `X-Api-Key` header. |
| `jellyfin` | Movies, shows, episodes, per-user states and playback entries from the activity log, using a Jellyfin API key. Set `activity` to false if that endpoint is inaccessible. Only the entries still exposed by the server can be recovered. |
| `emby` | [Emby library and per-user states](https://dev.emby.media/doc/restapi/Browsing-the-Library.html). Include the appropriate base path, commonly `/emby`. Set `monitor` to true to opt into [live session recording](https://dev.emby.media/reference/RestAPI/SessionsService/getSessions.html). The preview has been tested with simulated Emby responses only. |
| `seerr` | [Requests from Seerr](https://docs.seerr.dev/api/get-all-requests/) and cached title metadata. Use this type for Overseerr or Jellyseerr versions that implement the same API. These variants still need live testing. Set `details` to false to skip metadata lookups. Full request access is needed. |
| `radarr`, `sonarr` | [Radarr](https://radarr.video/docs/api/) and [Sonarr](https://sonarr.tv/docs/api/) v3 inventory, availability, quality and historical changes. Download activity alone does not establish who requested or watched something. |

## Reading the dashboard

Use **Rows** to choose 25, 50, 100, 250 or **All** in each table. Recent activity also offers an eight-row preview. Click a column heading to sort every matching row and click it again to reverse the order. In Viewers, **Watched** and **Plays** sort independently. On narrow screens the **Sort** menu includes any hidden columns.

Each browser remembers page size and sort order separately for each table. Changing a filter or sort resets the page. **All** keeps the full list on one scrollable page. For long tables Reel renders rows near the screen as you scroll. Use Reel’s search to find titles across the full list, since the browser’s Find command only sees rendered rows.

Open [**Viewers**](viewers.png) to see people with plays or requests in a date range. Choose a name to compare recorded time, completed watches, repeat requests and individual titles. An account with requests alone is included. Configure aliases in **Settings → Matching** for separate accounts that belong to the same person.

**Requests → Available · no watch** shows current approved or completed requests where Seerr reports the requested edition available and Reel has no subsequent watch evidence for the requester. Check availability, aliases and coverage before drawing conclusions.

## Upgrading to 0.4.0

Keep the existing appdata folder, settings and agent token. The first import collects episode and track information, so allow extra time for a large library. Plex metadata and Sonarr calendars are cached between full imports. **Connections → Full import** refreshes those caches and reads older Tautulli delivery information if that connection is active. An archived Tautulli source stays offline.

Reel begins recording successful visibility snapshots and coverage checks on upgrade. The first observation adds no elapsed time. Subsequent consecutive imports build the timeline. Configure viewer aliases so that a Seerr requester can be linked to their Jellyfin or Emby account. Plex contributes library visibility only. An earlier file creation date is an estimate.

Open a series to compare **Season progress** for a viewer against aired episodes, copies in the library and episodes visible in their account. Configure Sonarr for air dates. Rewatches count once per episode. Review any missing episodes and coverage warnings before applying a next-season rule.

The track panel checks English by default. A language listed on a file can differ from what a viewer selected. Reel records selections only when the live server supplies them. **Watch history** distinguishes brief starts of up to two minutes from partial plays and flags partial plays with no subsequent session after 14 days. These are review filters. A gap in monitoring can hide a return.

## Moving on from Tautulli

Reel checks Plex and Jellyfin directly for active video sessions. **Overview** shows Now Playing while a stream is active. **Connections** reports check health and compares direct Plex capture with the paired Tautulli history. See the [transition plan](plan.md) before switching over.

## Interpreting activity

A **play** is a reconciled session. It can be partial. A session marked **Watched** has a Plex history mark, a positive Tautulli completion report or a corroborating played state. Manually marked items and sync tools can affect these results. Recorded time uses reported durations where available and otherwise may include estimates from direct polling. Estimated durations are marked with ≈ in Watch history. Unknown durations are excluded, including plain Jellyfin activity-log entries. Hover over the metric for coverage.

Reel retains a normalised source journal keyed by service, record type and source ID. A refresh updates the current record for each key. It preserves historical sessions, segments, requests and changes, plus the last known state of items that leave a catalogue. This is a media history import. It does not copy videos, upstream databases, account credentials into the journal, IP addresses or stream logs. Missing history, overwritten user states and unknown identities cannot be reconstructed with certainty.

See [the matching and agent guide](agents.md) for the rules, limits and sample queries. No endpoint edits an upstream service or removes media.

## Operations and privacy

- The dashboard and its data routes share the same access policy. The agent token protects `/api/v1` and `/mcp`. The dashboard has its own access settings. Keep the service private or use an authenticated proxy. The API keys may have wider privileges in their source apps. Prefer dedicated credentials and restrict filesystem and backup access.
- Settings uses a browser session cookie with an eight-hour server limit. Only a digest of the session ID is kept in memory. The salted password verifier is stored in `admin.json`. Use **Lock** on shared devices. A restart ends settings sessions. To recover a lost settings password, stop Reel, move `admin.json` out of the data folder to secure storage and start Reel. The new setup code is readable only from appdata. Never share it or the contents of a config file. Use an encrypted trusted network or HTTPS with a proxy that preserves the Host header.
- Preserve `config.json`, `admin.json` and `reel.sqlite`. To take a cold backup, stop the container, copy the entire appdata directory including any WAL files, then start the container. Restore with Reel stopped and ownership set to UID 99 and GID 100. Treat the backup as sensitive.
- Use **Connections → Full import** after restoring an upstream backup or correcting an import. Re-running imports upserts stable source IDs. `docker logs reel` shows counts and service errors. For an aggregate report run `node scripts/audit.js /path/to/appdata` on a host with Node installed, preferably while Reel is stopped.
- Use `npm test` and `npm run build` before redeploying. After an import finishes, run `docker exec -i reel node --input-type=module - < scripts/verify-agent.js` from the source tree on the Docker host. It checks MCP and REST against one stable snapshot and prints aggregate counts. It needs agent access enabled and loopback allowed. See [the preview and release plan](plan.md).
