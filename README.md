# Inkwell

A self-hosted writing tracker that makes a game of it. Log your words, finish your scenes, fill the bottle, and race your friends.

![The Today page: a bottle filling with ink towards the daily goal, with goals, a leaderboard and a chart of the last 30 days](docs/today.png)

- **Goals made for writers**: write a scene, edit a scene (both with notes and a due date), words every day, or words by a date.
- **Counts your Google Docs**: link a story, and a [browser extension](#count-words-in-google-docs) logs what you write in it. Only the word count is sent.
- **Charts**: words per day against your daily goal, progress against a steady pace, a year at a glance, and breakdowns by weekday and project.
- **A game**: XP, levels, streaks with a built-in rest day, 24 seals to earn, and ink colours to unlock.
- **Friends**: a leaderboard, races, team challenges and cheers. Friends see your word counts and wins, never your titles or notes. Writing late on a challenge's last day still counts if it's logged the day after, and then the result is final.
- **Installs like an app** on phones and computers, straight from the browser.
- **Yours**: one small server and one SQLite file. No accounts elsewhere, no tracking, and nothing loaded from other sites.
- **API and MCP first**: the web app is one client of a documented public API, and AI assistants get the same actions through MCP.

## Run it

On Linux with [Podman](https://podman.io) 4.6 or newer, as your normal user:

```sh
git clone https://github.com/landbryo/inkwell.git
cd inkwell
podman build -t localhost/inkwell .

mkdir -p ~/.config/containers/systemd
cp deploy/inkwell.container ~/.config/containers/systemd/
systemctl --user daemon-reload
systemctl --user start inkwell
loginctl enable-linger   # keeps it running after you log out, and starts it at boot
```

[`deploy/inkwell.container`](deploy/inkwell.container) is a Podman Quadlet: systemd runs Inkwell like any other service, without root and with no daemon. To change the port or other settings, edit your copy, then run `systemctl --user daemon-reload` and `systemctl --user restart inkwell`. See the logs with `journalctl --user -u inkwell`.

On a Mac or Windows, `podman machine` has no such service, so start it directly after building:

```sh
podman run -d --name inkwell -p 127.0.0.1:3000:3000 -v inkwell-data:/data localhost/inkwell
```

Either way, only the machine running Inkwell can open it at first. Create the admin account, then to let in phones and other computers on your network, change `127.0.0.1:3000:3000` to `3000:3000` in your copy of `inkwell.container` (or in the `podman run` command) and restart it. That also opens the port on the machine's IPv6 address, which can be reachable from the internet, so check that your router or firewall blocks it.

Or with [Node.js](https://nodejs.org) 22.18 or newer and [pnpm](https://pnpm.io/installation):

```sh
pnpm install
pnpm build
pnpm start
```

Open <http://localhost:3000> and create the first account, which becomes the admin. Do this before you let anyone else reach the server. Everyone else joins with an invite link from the Friends page, or through [a sign-in provider](#sign-in-with-pocket-id-or-another-provider), and you can make any of them an admin under Settings.

To look around with made-up data first:

```sh
pnpm demo
DATA_DIR=demo-data pnpm start
```

### What it needs

Any 64-bit machine that runs Node, such as a Raspberry Pi 3 or newer. There is no separate database server. With Node 22 it can also run on 32-bit ARM, without a container.

### Settings

| Variable | Default | |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `HOST` | All addresses | Address to listen on, such as `127.0.0.1` for this machine only |
| `DATA_DIR` | `./data` (`/data` in the container) | Folder for the database |
| `TRUST_PROXY` | `false` | Set to `true` only behind a reverse proxy, so sign-in limits apply per visitor. Without it, everyone behind the proxy shares one limit. Several proxies in a row are fine if they run on one machine |
| `BACKUPS_KEPT` | `30` | How many backups to keep in the data folder. Older ones are deleted when a new one is made |
| `PASSWORD_SIGN_IN` | `true` | Set to `false` to sign in only through a provider |

The settings that start with `OIDC_`, and `PUBLIC_URL`, are explained under [sign-in providers](#sign-in-with-pocket-id-or-another-provider).

To let friends in from outside your home, put Inkwell behind a reverse proxy with HTTPS, such as Caddy, or a tunnel. The proxy should pass on the `Host` and `X-Forwarded-Proto` headers.

### Sign in with Pocket ID or another provider

Inkwell can use [Pocket ID](https://pocket-id.org), or another OpenID Connect provider, so nobody needs an Inkwell password. Without these settings, it uses passwords only.

1. Create the admin account with a password first. Signing in through a provider never makes an admin.
2. In the provider, add a client with the callback address `https://inkwell.example.com/sign-in/callback`, using your own address. In Pocket ID, also turn on PKCE, and allow the group that may use Inkwell. Other providers must accept the client secret by `client_secret_post`.
3. Give Inkwell these settings and restart it:

| Variable | |
|---|---|
| `OIDC_ISSUER` | The provider's address, such as `https://id.example.com` |
| `OIDC_CLIENT_ID` | From the provider |
| `OIDC_CLIENT_SECRET` | From the provider. Leave out for a public client |
| `OIDC_NAME` | What the button calls it, such as `Pocket ID` |
| `OIDC_GROUP` | Only people in this group can sign in with the provider, and they need no invite. It must match the name in the provider's `groups` claim exactly |
| `PUBLIC_URL` | The address people open Inkwell at, such as `https://inkwell.example.com` |

With Podman, keep the secret out of the unit file: run `podman secret create inkwell-oidc -`, paste the secret, press Ctrl+D twice, then use the `Secret=` line in [`deploy/inkwell.container`](deploy/inkwell.container).

- **Members who already have an account** choose Connect in Settings, or sign in through the provider and pick "I already have an Inkwell account". Either way they enter their Inkwell password once, and keep everything. Accounts are never matched by username or email.
- **New people** choose a name the first time they sign in. If `OIDC_GROUP` isn't set, they also need an invite.
- **Password sign-in** stays on, for anyone with a password and whatever their group, until you set `PASSWORD_SIGN_IN=false`. After that, a password only serves to connect an older account.
- **Removing someone** from the group stops new sign-ins. They stay signed in on their devices for up to 60 days, and their API tokens keep working, so pause them under Settings as well.
- **API tokens and MCP** work the same with or without a provider.

If the provider is lost for good, set `PASSWORD_SIGN_IN=true` and reset the admin's password as described below.

### Install it as an app

On an `https` address, Inkwell installs on Android, iPhone, iPad and computers. Everyone finds the button, or the steps for their browser, under **Settings**, and phones get a reminder on the Today page.

- The app always loads from your server, so updating the server updates everyone. An app that's already open offers the new version, or picks it up when its user changes pages.
- It keeps no copy of anyone's writing on the device. Without a connection it says so, and words can't be logged until it's back.

If a login proxy such as oauth2-proxy guards Inkwell, let these files through without signing in. Some browsers fetch them without cookies, and then the install fails or the icon is missing. They hold only the app's name and icon:

```
/manifest.webmanifest
/icon-192.png
/icon-512.png
/icon.svg
```

For oauth2-proxy handling the requests itself, that is `--skip-auth-route='GET=^/(manifest\.webmanifest|icon-(192|512)\.png|icon\.svg)$'`. Keep everything else behind the login, including `/sw.js`. When the proxy's login runs out, Inkwell asks people to sign in again.

### Count words in Google Docs

An extension for Chrome, Edge and other Chromium browsers logs the words you write in Google Docs. It works on a computer. Words written on a phone are picked up the next time that browser is open, and count towards that day. Inkwell needs an `https` address for this, or `localhost`.

1. On the Today page or under Settings, choose **Get the extension** and add it from the [Chrome Web Store](https://chromewebstore.google.com/detail/inkwell-for-google-docs/aeaelhpedcclldiojfloeapfhgjlchch). It works with any Inkwell server.
2. Open Inkwell, click the extension's icon and choose **Connect**. This makes an API token for that browser that can only see your linked docs and send their word counts. **Disconnect** in the extension revokes it, or you can do that under Settings.
3. Paste the link to your Google Doc on the project's page.

While the browser is open, the extension asks Google for a plain-text copy of each linked doc every 5 minutes, with the Google account you're already signed in to. It counts the words on your computer and sends only the number to Inkwell.

- The first count is a starting point and earns no XP. After that, added words are writing and removed words are editing.
- Words land on the day they're counted. If you wrote some just before midnight, choose **Wrote some of this yesterday?** on that session on the Today page.
- Text pasted into a doc counts as writing, because only the total is known. Delete that day's entry if it wasn't.
- What the extension reads and keeps is in its [privacy policy](docs/extension-privacy.md).
- Every tab in Google's plain-text copy counts, so keep notes you don't want counted in another doc.

Google doesn't document that copy as an API, so it could change. Logging by hand always works.

### Backups and updates

```sh
podman exec inkwell node scripts/backup.ts   # with Podman
pnpm backup                                  # with Node.js
```

This is safe while Inkwell is running and saves a copy in the data folder, under `backups`, where the newest 30 are kept. The database and its backups can only be read by the account Inkwell runs as. Copy it to another machine from there. With Podman, `podman cp inkwell:/data/backups .` gets the copies out.

To update with Podman:

```sh
git pull
podman build --pull=newer -t localhost/inkwell .
systemctl --user restart inkwell
```

With Node.js, run `git pull && pnpm install && pnpm build`, then restart. The database upgrades itself.

If the admin is locked out, run `podman exec inkwell node scripts/reset-password.ts <username>`, or `pnpm reset-password <username>`.

## API

Every action is available at `/api/v1`. Make a token under Settings, then:

```sh
curl -H "Authorization: Bearer inkw_..." http://localhost:3000/api/v1/dashboard

curl -X POST http://localhost:3000/api/v1/entries \
  -H "Authorization: Bearer inkw_..." -H "Content-Type: application/json" \
  -d '{"projectId": 1, "words": 450}'
```

Your server has a full reference at `/api/docs`, and an OpenAPI 3.1 description at `/api/v1/openapi.json`.

## MCP

The same actions are tools at `/mcp`, over streamable HTTP. For Claude Code:

```sh
claude mcp add --transport http inkwell http://localhost:3000/mcp \
  --header "Authorization: Bearer inkw_..."
```

Then ask things like "log 600 words on my novel" or "how far behind am I on my June goal?" A read-only token only offers the tools that read. Tokens can't manage passwords, invites, members or other tokens. Changing your password revokes your tokens unless you choose to keep them, and an admin resetting it always does.

Assistants also see text other members wrote, such as challenge names. Inkwell tells them not to act on it, but a read-only token is the safest choice for one that doesn't need to log writing. Clients that can only sign in with OAuth aren't supported yet.

## How the game works

| | XP |
|---|---|
| Writing | 1 for every 10 words, up to 500 a day |
| Editing | 1 a minute, up to 120 a day |
| Meeting your daily goal | A tenth of the target, up to 50 |
| Finishing a scene goal | 100, plus 50 if it's on time |
| Reaching a word goal | 1 for every 50 words in the goal, up to 1,000 |

- Words cut while editing lower a project's total, but never your XP, streak or goals.
- Up to three finished goals pay out each day, so splitting work into tiny goals doesn't win.
- A streak survives one missed day in any seven.
- XP is worked out from the log each time, so correcting an entry corrects everything.

## Development

```sh
nvm install         # the Node version in .nvmrc, the same as the container's
pnpm install
pnpm dev            # web app on :5173, API on :3000
pnpm test
pnpm typecheck
```

Every feature is an *operation* in `server/ops`: a name, a route, an input schema, an output schema and a function. The REST routes, OpenAPI document, reference page and MCP tools are generated from that list, so **a new feature starts as an operation** and the web app calls it like any other client. The tests check that every operation is documented and offered over MCP, and that replies match their schemas.

| | |
|---|---|
| `shared/schemas.ts` | What the API returns |
| `server/ops/` | The operations |
| `server/progress.ts` | The rules: XP, streaks and goal progress |
| `server/game.ts` | Levels, seals, leaderboards and challenges |
| `server/oidc.ts` | Sign-in through a provider |
| `server/db.ts` | The database and its migrations |
| `web/src/` | The web app, in Preact |
| `extension/` | The browser extension that counts words in Google Docs. `pnpm build:extension` puts it in `dist-extension`, to load in Chrome, and packs `inkwell-extension.zip` for the store |
