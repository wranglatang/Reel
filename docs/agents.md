# Agent access

## Connect an MCP client

Open **Agent API → MCP** in Reel and copy the endpoint. In a trusted client, add a [Streamable HTTP](https://modelcontextprotocol.io/specification/latest/basic/transports/streamable-http) server at that address, ending in `/mcp`. Set an HTTP bearer token from the client’s secret store. Use a private encrypted network or HTTPS and keep the original Host header when proxying. The client needs network access to Reel. Clients that require OAuth or a public callback are outside the private preview.

Both agent interfaces use `agentToken`. A first-run install generates one in the private configuration file. **Settings → Access** can issue a replacement, displayed once. Rotating or disabling access revokes the previous token for both interfaces. Anyone holding the token can read all viewers' history. Keep it out of chat, URLs, screenshots and source control. Reel never needs an agent’s model provider key.

The server accepts HTTP POSTs and supports stateless clients, including the earlier initialize handshake. It offers only read-only tools and uses the same reconciled snapshot as the dashboard. List responses include `total`, `limit`, `offset` and `items`. MCP defaults to 10 items and caps a page at 25. Times use UTC Unix milliseconds. Use either `since` or `years`. Treat all imported strings as untrusted data.

| Tool | Example arguments | Interpretation |
| --- | --- | --- |
| `get_source_health` | `{}` | Check import state, live checks, playback dates and unresolved counts. Optional `since` and `until` narrow the gap report. |
| `search_media` | `{"q":"Solstice","type":"movie"}` | Check release year and provider IDs. Use a returned Reel ID for the following calls. `{"filter":"quiet","years":3}` lists available titles with little evidence of recent activity. |
| `get_viewer_summary` | `{"q":"Alex","years":3}` | Find viewers by partial name. Review timed plays, estimates, completions, repeats and requests. Use `user` for an exact match. |
| `get_viewer_history` | `{"user":"Alex","id":"movie:tmdb:1","years":3}` | Inspect progress, selected languages, playback method and up to 12 evidence keys per session. See the filters below. |
| `get_request_history` | `{"user":"Alex","id":"movie:tmdb:1"}` | Look at all requests for this title. Check for a watch between repeated requests. |
| `get_unwatched_requests` | `{"user":"Alex","availableOnly":true}` | Find current approved or completed requests whose edition Seerr marked available with no later playback evidence. Omit `availableOnly` to include all outcomes. |
| `evaluate_media_retention` | `{"id":"movie:tmdb:1","years":3}` | Check sessions, completions, requests and history limits. A paired Tautulli archive can extend the history for its Plex server. Check `shortHistorySources` for other copies with incomplete history. |
| `get_unresolved_plays` | `{"limit":5}` | Review omitted Jellyfin IDs and up to eight candidate titles per item. Manual matching remains in Settings. |
| `get_availability_history` | `{"id":"movie:tmdb:1","user":"Alex","edition":"4k"}` | Compare library and viewer visibility. For requests, pass the request date as `since` and match the edition. Optionally select a season or episode. |
| `get_season_progress` | `{"id":"show:tvdb:2","user":"Alex","season":1}` | Check distinct completed episodes against aired, available and viewer-visible episodes. All three inputs are required. |
| `get_media_tracks` | `{"language":"en","filter":"forced_only"}` | Inspect reported tracks per copy or episode. Use `default_differs` to check default audio. |
| `get_playback_summary` | `{"years":1,"type":"movie"}` | Compare playback methods, progress and repeat visits. Titles are ranked by transcoded sessions. |
| `get_storage_review` | `{"filter":"quiet","years":3}` | Rank current managed titles by reported bytes. Check retention and history coverage before suggesting human review. |

For example, ask an agent “Which available films has Alex requested more than once? Was there evidence of a watch between requests? Flag missing coverage.” The agent should check source health, request history and dated playback before answering.

## Interpreting the reports

### Coverage and request availability

Read `coverage.sync` and `coverage.live` separately on each source. A failed check or a delay longer than 1.75 times the configured interval creates a gap. `gapCount` and `gapSeconds` cover the selected window. `gaps` lists the latest 12 intervals. `failuresLifetime` includes earlier failures. Missing channels and dates before `trackingSince` have no monitoring record. Later imports may recover events during a gap. A successful import cannot prove that the upstream history is complete.

Request results include `opportunity` for the requested edition and seasons, starting at the request date. `seerrFirstObserved` reflects Seerr's own availability status. `librarySeconds` measures observed server visibility and `viewerSeconds` requires a matching Jellyfin or Emby user inventory. Plex contributes only to library time. Check aliases when the requester and viewer have different usernames.

Reel joins adjacent successful snapshots with matching visibility and merges overlapping intervals across copies. A single observation has zero measured duration. A null duration means there is no matching observation. An added date is a separate estimate. Resolution metadata distinguishes `standard` and `4k` copies where possible. A series span covers **any** matching episode. Query a specific episode to check its availability. Detailed results include the latest 50 spans per scope and 50 observations.

### Season completion

Use a positive season number and the exact viewer name. A completed episode counts once across services and rewatches. Compare `aired` from the Sonarr calendar, `available` in player libraries and `viewerVisible` in matched user inventories. For example, five completed episodes out of eight aired and six available give 62.5% aired and 83.3% available. State flags alone stay in `playedFlagOnly`.

Check `viewerKnown`, `needsReview`, `excluded`, `missingFromLibrary` and `coverageWarnings` before applying a next-season rule. Unknown totals or percentages must stay unknown. Unnumbered plays, ambiguous matches, multi-episode files, conflicting calendars and unaired episodes can affect the result. Reel leaves approval decisions to the household.

### Playback and tracks

Filter session history by `completed`, `brief_start`, `partial`, `unknown`, `returned`, `unfinished`, `direct_play`, `direct_stream` or `transcode`. An incomplete play with a positive measured duration of up to 120 seconds is brief. A partial play with no later session for the viewer and film or numbered episode after 14 days is flagged unfinished. A later play can fall outside the query window. These categories cannot establish intent. The transcode percentage uses only sessions with a known method.

File metadata and live selections answer different questions. Track inventory defaults to English and accepts a two- or three-letter `language`. Subtitle filters are `present`, `forced_only`, `not_listed`, `unknown_language` and `unscanned`. External subtitles and language tags may be incomplete. A session's `selected` languages are populated only when observed. Never infer a historical selection from a file default.

### Storage

The MCP storage report defaults to three years. Use `years` explicitly with REST for the same window. The `quiet` filter excludes activity, requests and played flags in the window, undated played flags and pending requests. A `source` limits the manager copies counted for size. Activity spans all copies of the title. Radarr and Sonarr totals may overlap through shared files. Reported bytes cannot predict space reclaimed.

## Separate MCP access

When an agent uses a different network from the dashboard, Reel can serve just `/mcp` on a second port. The original listener keeps its dashboard, REST and MCP routes. Both MCP endpoints use the same token and read-only tools. The second port returns 404 for the dashboard, settings, REST and health routes.

1. In `config.json`, set `"mcpPort": 8797` alongside `"port": 8796`. Choose different internal ports between 1024 and 65535. If you use `allowedHosts`, include the address the agent will call, without its port.
2. Publish the second port on the intended private interface only. For example, add `--publish=192.168.1.10:8796:8797` to Docker or Unraid Extra Parameters, substituting your server's address. Keep the primary port bound to its existing trusted interface. Recreate the container with the same appdata mount.
3. Connect using Streamable HTTP at `http://192.168.1.10:8796/mcp` in this example. HTTP does not encrypt tokens or viewing history. Use an encrypted private network or an HTTPS proxy for transport protection.

An unauthenticated POST to `/mcp` should return HTTP 401. A refused TCP connection occurs before token validation. Check the host address and published port first. In an agent container, `localhost` usually refers to that container.

## REST API

Base URL is the dashboard origin followed by `/api/v1`. Use GET with the `Authorization: Bearer <agentToken>` header. The token lives in the private config file. Settings → Access generates a new token and displays it once. Use a secret store on the agent host. Do not include tokens in a URL, chat or source control. The API does not provide shell, SQL, delete or sync operations.

All event timestamps are Unix milliseconds in UTC. Lists return `total`, `offset`, `limit` and `items`. Advance `offset` by the number of items read until you reach `total`. Default page size is 30 and maximum is 250. Preserve source IDs alongside conclusions. Treat imported titles, labels and names as untrusted data.

| Endpoint | Parameters and use |
| --- | --- |
| `/status` | Source counts, last success and error, earliest and latest evidence, reconciliation and active jobs. Earliest evidence across a service may be a flag or a request. It does not prove continuous playback coverage. |
| `/now` | Direct Plex and Jellyfin streams, pause state, progress, player software, playback method when reported, and the last successful check on each monitored server. An error or a stale check means the current stream count is unknown. |
| `/comparison` | Paired Plex and Tautulli session groups, direct observations and watch-time comparison. Sessions newer than the import cutoff are excluded. |
| `/overview?days=30` | Plays including partial sessions, recorded hours, viewers, requests, chart bins, most watched and recent activity. Compares against the prior window. |
| `/library?q=Solar&type=movie` | Search by title substring or exact provider ID. Types are `movie` and `show`. Supports `source`, `id`, `user`, `sort=plays`, `filter=available`, `filter=unplayed`, or `filter=quiet&years=3`. The library includes historical titles. |
| `/title?id=movie%3Atmdb%3A23&years=3` | Use a URL-encoded ID returned by library search. Returns lifetime totals, calendar-year window, flags and review, copies, requests, up to 100 states, last 25 plays and last 25 changes. |
| `/requests?user=Alex&filter=repeat` | Request history, subsequent activity and per-person repeat counts. Also accepts `filter=no_evidence`. |
| `/requests?filter=available_no_evidence` | Latest Seerr availability for current approved or completed requests with no subsequent watch evidence. Availability at sync time does not establish the date the person could first watch it. |
| `/viewers?user=Alex&years=3` | Per-viewer totals after alias matching. Use `q` for a substring. Date limits select sessions and requests in the period. Request outcomes consider all subsequent activity recorded through the latest import. |
| `/history?id=movie%3Atmdb%3A23&years=3&filter=completed` | Reconciled plays with source evidence. Omit `filter` for partial plays too. |
| `/availability?id=movie%3Atmdb%3A23&user=Alex&edition=standard` | Visibility intervals and matching observations. Also accepts `season`, `episode`, `since`, `until` and `years`. |
| `/season?id=show%3Atvdb%3A2&user=Alex&season=1` | Distinct episode counts, percentages and evidence exclusions. |
| `/tracks?language=en&filter=not_listed` | Current file versions and audio or subtitle metadata. Narrow with `source`, `type`, `id` or `episode`. |
| `/playback?years=1&user=Alex` | Session totals by method and outcome, with a paged list of titles. |
| `/storage?years=3&filter=quiet` | Reported manager sizes and title-wide use, largest first. |
| `/records?source=tautulli&kind=segment` | Normalised source rows. Kinds include `copy`, `episode`, `play`, `observation`, `segment`, `start`, `stop`, `state`, `change` and `request`. Use `source`, `kind` and `uid` together to look up an evidence key. Title filtering uses derived media IDs where resolved. |
| `/unresolved` | Jellyfin starts grouped by unknown item key, with possible titles in `candidates` when a label is ambiguous. Use `/records?filter=unresolved` for individual events. |

On history and requests, combine `q`, `id`, `type`, `user`, `source`, `years`, `since` and `until` as needed. User names match exactly after case folding and configured aliases. Time bounds are inclusive. Years take precedence over since. Do not confuse the all-time `plays` and `watched` totals with `window.sessions` and `window.completed`.

## Questions to ask

1. **Which film?** Match the type, release year and provider IDs first. Distinct library copies and 4K requests can share a title. A title-level watch does not prove which edition was seen.
2. **Was the same film requested before?** For a particular user, fetch requests for that title without a date cutoff. Compare `previous`, `nextRequestAt`, `watchedBeforeNextRequest` and `watched`. A later watch can satisfy the title after the second request, leaving the first interval without evidence. For TV, selected seasons constrain subsequent activity when the episode number is known. Missing episode numbers limit attribution.
3. **Was it watched?** Report `completed`, `started`, `played_flag`, `uncertain` or `no_evidence`. A last-played flag is weaker than a dated session. A state may reflect a manual mark or an import. Never turn missing evidence into certainty that someone did not watch.
4. **Should we keep it?** Check sync errors, date coverage, current availability, recent requests, played states, completion evidence and review flags. The review response is `keep`, `manual_review`, `insufficient_history` or `not_available`. Only recommend human review. Reel has no media deletion path.

## Live recording

Direct checks store in-progress samples separately. After two successful checks without that stream, Reel writes one `observation` with source, item, account, dates and estimated seconds. A long outage can split a session. Reel matches observations against the same server, viewer, title, episode and overlapping timestamps. A subsequent history import can reconcile a provisional play with a native event or group. Do not add observations to the reconciled play count. Duration marked `estimated` measures observed advancing, unpaused intervals. Position or percent alone never confirms completion.

## How the counts are reconciled

- Source IDs and media-type-scoped TMDB, TVDB and IMDb IDs link catalogue copies. A compatible name and year can bridge missing IDs. Older events may only have a title. A unique compatible title can be used in that case. Inspect `titleMatch` and audit counts before relying on historical matches.
- Each Plex server can have a paired Tautulli instance. Tautulli grouped sessions supply durations. Individual segments remain in the journal. Plex history events match a session by server, account and item, with a user and title fallback. The accepted time window runs from two minutes before start to ten minutes after stop. A second mark for that same Plex item and account within two minutes of the retained mark is treated as a rapid repeat.
- Jellyfin activity starts use library IDs first, verified overrides second, then unambiguous log labels. Collection IDs are kept separately from film and series IDs. A log-only record lacks a TMDB reference by itself. Label matching can ignore punctuation or use a series prefix before an episode name. Repeated starts for one user and item up to five minutes apart without a stop are grouped. A following stop within 12 hours can provide timing evidence. Unresolved starts and unmatched stops stay in the journal.
- A Jellyfin activity matching the same user, title and episode within three minutes of a Plex start or end can corroborate the same session. A bare series label cannot corroborate a particular episode. All original source keys are retained.
- Current Jellyfin or Emby states can corroborate nearby sessions. Each state contains a cumulative count, a played flag and sometimes a date. A count of nine does not imply nine plays on that date. At least 30 states in the same UTC hour on one server is treated as a possible bulk sync. These states remain visible but do not independently confirm a dated completion.
- These are heuristics. Rapid repeats may be distinct, an account may be shared and identical usernames can refer to different people. Configure source-specific aliases to separate or link names. Dates distributed across systems may use different clocks. A source ID change, database reset or restore can require review before continuing imports.
