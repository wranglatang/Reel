# Reel rollout

## 1. Public beta · 0.4.0

Run one non-root Docker container with a single appdata mount. Store the configuration, agent token and SQLite database together. Import the complete accessible history from each configured service, then run overlapping updates and daily history checks.

The current implementation separates read-only service connectors, SQLite storage, a rebuildable reconciliation view and a small React dashboard. One backend serves the dashboard and versioned agent API. No hosted analytics or AI service receives viewing data.

### Product priorities

- First verify historical matches and live capture. Keep a count of unresolved items and label-only matches. Prefer preserving uncertainty over assigning a play to the wrong remake.
- Validate the thirteen read-only MCP tools against real agent questions. Reuse the same query and reconciliation code as REST. Test request history across aliases, repeat requests, missing coverage and individual viewer summaries. Keep settings, upstream credentials and media changes out of agent tools.
- Compare the new Viewers report with individual source histories. Confirm the distinction between known durations, estimated times and sessions with no duration.
- Verify opt-in Emby recording with an actual server before recommending it for wider community use. Exercise a paused movie, a TV episode and a reconnect. Check completion evidence after a user-state refresh.
- Use Jellyfin for the Friday newsletter. Leave concurrent stream analytics, geography, notifications and webhooks out of scope. Now Playing continues to show active streams.
- During the preview, changes are confined to Reel’s own container and appdata. Treat the Unraid host and the other services as production.

## 2. Moving to direct playback recording

Reel runs two loops in the same container. The live recorder checks Plex and Jellyfin sessions every 20 seconds by default. Emby uses this same interval when enabled. It stores in-progress sessions in SQLite so a restart can resume tracking. The existing import loop refreshes libraries, requests, user states, Plex history, Jellyfin activity and optional Tautulli history. A rebuild links overlapping records and keeps provenance. Tautulli becomes an optional historical source.

1. Run Reel alongside Tautulli. Start with two weeks of normal use and extend the comparison if Plex traffic is sparse. Compare short streams, pauses, resumes, multiple devices, episodes, direct play and transcoding. Test at least one actual Plex and Jellyfin playback on the intended server.
2. Review **Connections**. The comparison uses up to 14 days since the first successful check, excluding the last five minutes before the most recent successful Tautulli import. Compare Tautulli groups linked to Reel samples, unmatched Reel observations and total duration of matched sessions. A resumed play can have several observations. Check the actual history for both platforms, especially Jellyfin, which has no Tautulli baseline.
3. Keep Tautulli active until discrepancies are understood. Polling can miss brief plays, and dropped checks and pauses make observed watch time approximate. Device notifications, stream controls and detailed bandwidth history are outside this preview. Identify any Tautulli notifications or other integrations still in use before retiring the service.
4. When satisfied, run a final **Full import**, verify source counts and make a private backup. In **Settings → Services → Tautulli**, select **History only**. The archive remains available for reconciliation. No Tautulli request is made while archived. Leave credentials in place for a reversible trial or forget the key and re-enter it later. Switching import mode leaves the Tautulli container untouched.
5. Only after confirming that continued recording is accurate, decide separately whether to stop the Tautulli container. Maintain backups of both histories. If polling misses important sessions, investigate the gaps before retiring Tautulli.

## 3. Acceptance checks

- Compare each service's returned totals with Connections and the audit report. Check that a second import and a restart preserve source counts. Confirm an unavailable source cannot clear prior records.
- Spot-check a familiar movie across standard and 4K libraries, a remake with the same name, a TV episode, a resumed session, an owner account and a Jellyfin account with synced flags.
- Check repeat requests, including an earlier request followed by a later watch. Verify identity aliases where people use different account names. Review unresolved items before making retention decisions.
- Verify backups and restore using a separate test directory. Confirm dashboard access is limited to trusted users. Rotate any shared credentials before wider rollout.
- Test Emby and older request-manager variants against real instances before claiming compatibility. Check long-term growth, peak memory during imports and scheduled refresh times.

## 4. Community Applications release

Reel uses the approved [UNRAID-Launcher template repository](https://github.com/wranglatang/UNRAID-Launcher) for Community Applications. The [template in this project](../deploy/reel.xml) is a copy for testing. Use the same XML in both places. The image and support links belong to Reel.

1. Keep the [MIT licence](../LICENSE), GitHub Issues support link and image tags consistent with the [release checklist](../deploy/README.md). Publish only reviewed source and fictional demo images. Exclude config, appdata, server-specific templates and personal screenshots.
2. Run unit, browser, container, restart, backup and restore checks. Review dependencies, scan for secrets and scan the final image. Test a clean Unraid installation with the planned appdata identity.
3. After approval, publish a tagged linux/amd64 image and verify anonymous pulls. Check the image, README, support and icon URLs in the XML. Test upgrade and rollback with a copy of the database.
4. Follow the [Community Applications XML guidance](https://ca.unraid.net/submit/help/repository-xml). Review the template in a pull request against the approved repository. Check the [catalogue status](https://github.com/wranglatang/UNRAID-Launcher/issues/23) and verify an Apps-tab installation before announcing availability there.
