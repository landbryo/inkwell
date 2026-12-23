# Inkwell

A self-hosted writing tracker that makes a game of it. Log your words, finish your scenes, fill the bottle, and race your friends.

![The Today page: a bottle filling with ink towards the daily goal, with goals, a leaderboard and a chart of the last 30 days](docs/today.png)

- **Goals made for writers**: write a scene, edit a scene (both with notes and a due date), words every day, or words by a date.
- **Charts**: words per day against your daily goal, progress against a steady pace, a year at a glance, and breakdowns by weekday and project.
- **A game**: XP, levels, streaks with a built-in rest day, 24 seals to earn, and ink colours to unlock.
- **Friends**: a leaderboard, races, team challenges and cheers. Friends see your word counts and wins, never your titles or notes.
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

Open <http://localhost:3000> and create the first account, which becomes the admin. Do this before you let anyone else reach the server. Everyone else joins with an invite link from the Friends page, and you can make any of them an admin under Settings.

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
| `TRUST_PROXY` | `false` | Set to `true` only behind a reverse proxy, so sign-in limits apply per visitor |

To let friends in from outside your home, put Inkwell behind a reverse proxy with HTTPS, such as Caddy, or a tunnel. The proxy should pass on the `Host` and `X-Forwarded-Proto` headers.

### Backups and updates

```sh
podman exec inkwell node scripts/backup.ts   # with Podman
pnpm backup                                  # with Node.js
```

This is safe while Inkwell is running and saves a copy in the data folder, under `backups`. Copy it to another machine from there. With Podman, `podman cp inkwell:/data/backups .` gets the copies out.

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

Then ask things like "log 600 words on my novel" or "how far behind am I on my June goal?" A read-only token only offers the tools that read. Tokens can't manage passwords, invites, members or other tokens. Clients that can only sign in with OAuth aren't supported yet.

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
| `server/db.ts` | The database and its migrations |
| `web/src/` | The web app, in Preact |
