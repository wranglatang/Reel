<p align="center"><img src="public/reel.png" alt="Reel" width="84"></p>

# Reel

Reel brings Plex and Jellyfin playback history, Seerr requests and your media libraries into one private dashboard on Unraid. Check whether a requester watched a film, compare standard and 4K copies, or find titles with no recent activity. Reel reads your services and never deletes media.

**Public beta · 0.4.0** · [Install on Unraid](#run-on-unraid) · [Try the demo](#try-the-demo) · [Report an issue](https://github.com/wranglatang/Reel/issues)

The [x86-64 Docker image](https://github.com/wranglatang/Reel/pkgs/container/reel) is public. If Reel is missing from your Apps search, [import the same Unraid template](#import-the-template-manually) or [install the image directly](#install-the-published-image).

![Reel overview with fictional sample data](docs/overview.png)

## What can I find out?

| Question | Where to look |
| --- | --- |
| Has someone requested the same film twice? | **Requests** shows repeat requests. Open a title to review requests and playback together. |
| Which available requests have no recorded watch? | Choose **Requests → Available · no watch**. Check the requester’s account matches and history coverage before drawing conclusions. |
| How often was a title played in the last three years? | Open a title and check **Last 3 years**, or ask an agent using `evaluate_media_retention`. |
| Who still watches a series? | [**Viewers**](docs/viewers.png) shows individual plays, completed watches, recorded time and requests. |
| Has someone finished a season? | Open a series and select a viewer and season. [Season progress](docs/season.png) compares distinct completions against episodes aired, in the library and visible to that viewer. |
| Did the requester have access? | Open the requested title to compare observed library time with viewer visibility. Reel starts measuring on the first successful import with version 0.4.0. |
| Which copies have English subtitles? | Open a title to inspect audio defaults and subtitle languages for each copy or episode. Forced-only and unscanned tracks are marked separately. |
| Which plays were transcoded or left unfinished? | Filter **Watch history** by playback method or progress. Check **Connections → History coverage** for gaps. |
| Which large titles have little recent use? | Sort **Library** by size and review the activity on each title. Radarr and Sonarr report sizes. Shared files can count more than once. |
| Can I retire Tautulli? | **Connections** compares Reel’s direct Plex observations with Tautulli session groups. Follow the [transition checks](docs/plan.md#2-moving-to-direct-playback-recording) before switching. |

Reel imports the history each service still provides. It groups overlapping events and keeps the source records for review. A play can be partial, and gaps in history can leave a watch unconfirmed. [How matching works](docs/agents.md#how-the-counts-are-reconciled).

## Run on Unraid

Use a private network. **The dashboard is open by default**, including viewer names and history once imported. Settings has a separate administrator password. Restrict access before adding services and use HTTPS or an encrypted private network to protect credentials.

### Community Applications

Once [Reel appears in the catalogue](https://ca.unraid.net/apps?category=all&q=reel), open **Apps** in Unraid, search for **reel** and choose the beta from **wranglatang**. Check that the image is `ghcr.io/wranglatang/reel:latest` before installing.

1. Keep **Dashboard and API** on TCP 8796 or choose another free host port. The template publishes the port on the server's interfaces. Limit access to trusted devices.
2. Keep **Configuration and database** at `/mnt/user/appdata/reel` or choose a private folder writable by UID 99 and GID 100. A fresh install needs an empty directory. Use one container per data folder.
3. Choose **Apply**. In **Docker**, open Reel's **WebUI** and follow [first sign-in](#first-sign-in). Configure media services inside Reel.

For an existing source installation, [back up appdata](docs/configuration.md#operations-and-privacy) first. Keep your port bindings, any [separate MCP listener](docs/agents.md#separate-mcp-access) and the original `/config` mount when changing images.

### Import the template manually

For a fresh install, run this in the Unraid terminal to download the [Community Applications template](https://raw.githubusercontent.com/wranglatang/UNRAID-Launcher/main/deploy/reel.xml). The command leaves an existing user template untouched.

```sh
dir=/boot/config/plugins/dockerMan/templates-user
mkdir -p "$dir" && (
  set -e
  if [ -e "$dir/my-reel.xml" ]; then
    echo 'A Reel template already exists. Check the existing container before installing.'
    exit 1
  fi
  tmp=$(mktemp "$dir/.reel.XXXXXXXX")
  trap 'rm -f "$tmp"' EXIT
  curl -fsSL https://raw.githubusercontent.com/wranglatang/UNRAID-Launcher/main/deploy/reel.xml -o "$tmp"
  mv -n "$tmp" "$dir/my-reel.xml"
)
```

In **Docker → Add Container**, select **reel** under user templates and follow the [installation steps](#community-applications). If Reel is already running, keep the existing container and its appdata.

### Install the published image

For a fresh installation on an x86-64 server, open the Unraid terminal and create the appdata folder once. The `0.4.0` tag selects this beta. Use `latest` to follow the image selected by Community Applications.

```sh
install -d -m 700 -o 99 -g 100 /mnt/user/appdata/reel
docker pull ghcr.io/wranglatang/reel:0.4.0
```

Replace the example IP below with a private address assigned to your Unraid host. Change the host port if 8796 is in use.

```sh
docker run -d --name reel --restart unless-stopped \
  --user 99:100 --read-only --tmpfs=/tmp:rw,noexec,nosuid,size=64m \
  --cap-drop=ALL --security-opt=no-new-privileges:true \
  -p 192.168.1.10:8796:8796 \
  -v /mnt/user/appdata/reel:/config ghcr.io/wranglatang/reel:0.4.0
```

### Build from source

Download the [source](https://github.com/wranglatang/Reel/archive/refs/heads/main.zip), extract it and run `docker build -t reel:local .` from its root. Use the appdata and `docker run` instructions above with `reel:local` as the image.

Alternatively, after creating the data folder, run `docker compose up -d --build` with [Compose](compose.yaml). The supplied file publishes port 8796 on all interfaces. Set the private bind address in `ports` first if needed. Use only one container per data folder.

### First sign-in

1. Open the WebUI or visit `http://192.168.1.10:8796/` using your server address and host port. Select [**Settings**](docs/settings.png).
2. In the Unraid container console, run `cat /config/admin-setup.txt`. Paste the one-time code into Reel and set an administrator password of at least 12 characters. The code expires on success.
3. Under **Access**, set a separate dashboard password if other people can reach Reel. The dashboard username is `reel`.
4. Under **Services**, pick a service, choose **Active**, enter its base URL and API key, then select **Test connection** and **Save changes**. Use an address reachable from the container. For separate 4K or kids’ libraries, add another instance with its own source ID.
5. Watch the first import in **Connections**. A large library can take several minutes. Use **Settings → Matching** to link different usernames belonging to one viewer.

| Service | What Reel reads |
| --- | --- |
| Plex and Jellyfin | Libraries, episodes, audio and subtitle metadata, playback history and live sessions. Jellyfin also supplies per-user inventories, playback states and activity log entries. |
| Tautulli | Optional historical Plex session groups, segments, durations and playback methods. |
| Seerr | Requests, requesters, availability and title metadata. Compatible Overseerr and Jellyseerr variants still need live testing. |
| Radarr and Sonarr | Multiple movie and series libraries, availability, reported file sizes and change history. Sonarr supplies episode air dates. |
| Emby | Experimental library and user states with opt-in live checks. Tested with simulated responses. |

## Configuration and backups

Reel saves changes to `/config/config.json` alongside its SQLite database. The file and its previous version can contain API keys. Protect the whole appdata folder and backups. No media mount, Docker socket or application environment variables are needed.

To back up Reel, stop the container, copy its entire appdata folder, then start it again. Restore with Reel stopped and the directory writable by UID 99 and GID 100. See the [configuration reference](docs/configuration.md) for service options, table controls, matching, password recovery and updates.

## Connect an agent

Open **Agent API** to copy the Streamable HTTP endpoint at `/mcp` or the REST base URL at `/api/v1`. Both use the same bearer token. Manage it under **Settings → Access**. A token grants read access to all viewers’ history. Keep it in your client’s secret store.

If the agent uses a different network, [configure a separate MCP listener](docs/agents.md#separate-mcp-access) to keep the dashboard on its original network. The [agent guide](docs/agents.md) covers all thirteen tools, evidence limits and sample questions. Reel sends no data to an AI provider on its own.

## Try the demo

With Git and Node.js 24.14 or later, run the following commands on your computer.

```sh
git clone https://github.com/wranglatang/Reel.git
cd Reel
npm ci
npm test
npm run build
npm run demo
```

Open [the demo](http://127.0.0.1:8797/). It uses fictional data, [sample artwork](docs/artwork.md) and a demo-only token of `demo`. Stopping the process discards the data. For a persistent local installation, use `npm start` after building. It listens on loopback port 8796 and writes to `./data`.

## Support and maintenance

[Open a GitHub issue](https://github.com/wranglatang/Reel/issues) with the Reel version, service type and steps to reproduce. Remove names, addresses, keys and viewing details. Never attach appdata or configuration files.

[Unraid template and release checks](deploy/README.md) · [MIT licence](LICENSE)
