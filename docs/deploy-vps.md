# Deploying Any Items HRMS: the web app on Vercel, the API on a VPS

This guide puts the web app on Vercel and the API on a server of your own (a VPS running
Ubuntu). To run everything on Vercel instead, see [deploy-vercel.md](deploy-vercel.md); the two
share the database and the R2 bucket steps.

## What runs where

| Part | Where it runs |
|---|---|
| The web app (React) | Vercel's CDN, at the HRMS's address, for example `https://hrms.your-company.com` |
| The API (Express) | Your VPS: Node.js 22 as a service, behind Caddy, which provides HTTPS, at `https://api.your-company.com` |
| The records | MongoDB Atlas ([deploy-vercel.md, section 1](deploy-vercel.md#1-the-database-mongodb-atlas)) |
| Photos and CVs | A private Cloudflare R2 bucket ([deploy-vercel.md, section 2](deploy-vercel.md#2-photos-and-cvs-a-cloudflare-r2-bucket)), or MongoDB without one |

People only ever open the HRMS's address. Vercel forwards every request under `/api` to the
VPS, so to the browser the web app and the API are still one address: the session cookie
belongs to that address alone, and no cross-site (CORS) settings are needed.

```
browser ──https──▶ hrms.your-company.com (Vercel)
                     ├─ the web app's files
                     └─ /api/… ──https + x-hrms-proxy-secret──▶ api.your-company.com (Caddy on the VPS)
                                                                   └─▶ the API on 127.0.0.1:4200 ──▶ Atlas, R2
```

**The API answers only what Vercel forwards.** Vercel adds a header holding `PROXY_SECRET` to
every request it forwards, replacing any copy a caller sent. The API refuses a request without
it (403, "This API answers only through the HRMS's web address"), so someone who finds the VPS's
address cannot go around Vercel. Only `/api/health` answers anyone, for uptime monitors: it says
whether the API and the database are up, and nothing else.

What the VPS changes compared with all-on-Vercel:

- **CVs of up to 10 MB** (4 MB with the API on Vercel, which takes at most 4.5 MB in a request).
- **A fixed address** for the API, so Atlas can accept connections from the VPS alone.
- **The server is yours to look after:** security updates, the disk, restarts. Vercel's own
  limit still applies to each request it forwards: two minutes.

## How much it handles

Measured on 19 Dec 2026 with the built API in production mode, set up as on the VPS, on a
laptop with MongoDB on the same machine and a company of 1,013 people (plan.md has the details):

| What | Result |
|---|---|
| One person's morning: sign in, the dashboard, check in, the dashboard again | 0.16 s of server time with the database next door, 0.3 s at 6 ms away, **3.4 s at 100 ms away** |
| 1,000 people checking in within one minute | All of them fine: half the visits took 0.17 s or less, 95% 0.46 s or less |
| The ceiling of one API process | About 24 check-ins a second (1,400 a minute), or 100 to 150 requests a second of people clicking around. One CPU core is then fully busy |
| 200 people pressing "Sign in" at the same moment | All signed in within 3.2 s |
| HR's month report for 1,013 people, while staff use it | 0.7 to 0.95 s |

What that means in people: someone using the HRMS asks the server for something about every 10
seconds, and a dashboard left open asks once a minute. One process at half its ceiling is
about 600 people clicking around at the same moment, or thousands with the HRMS open. A VPS
core may well be slower than this laptop's, so count on half that, and the morning check-in of
a few hundred people is still far below the ceiling.

**The database's distance matters most.** A page waits for 3 to 9 database round trips one
after another, so put the VPS in the same region as the Atlas cluster: at 100 ms apart, the
dashboard takes 0.7 s instead of 0.02 s. Memory stayed between 100 and 330 MB under load.

## 1. The VPS

Ubuntu 24.04 LTS, 1 GB of memory or more, in the region nearest the database (Mumbai for an
Atlas cluster in `ap-south-1`). Every request makes several round trips to the database, so
this matters more than the server's size.

1. **DNS.** Point `api.your-company.com` (an A record) at the VPS's address. Caddy needs it to
   get the HTTPS certificate.
2. **A user for the HRMS** and the firewall: only SSH and the web in.

```bash
sudo adduser --system --group --home /srv/hrms hrms
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

3. **Node.js 22** (from NodeSource's packages) and git:

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs git
```

4. **Atlas Network Access.** Replace `0.0.0.0/0` with the VPS's address: the database then
   accepts connections from that server alone.

## 2. The API

```bash
sudo -u hrms git clone https://github.com/Basiln7/hrms.git /srv/hrms/app
cd /srv/hrms/app
sudo -u hrms npm ci
sudo -u hrms npm run build -w @delta-hrms/backend
```

The build type-checks and writes `backend/dist/server.js`. The web app is not built here.

### The settings

Make a secret for the forwarding, once. It goes to the VPS and to Vercel, nowhere else:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Write `backend/.env.production` (the built server reads it), readable by the `hrms` user alone:

```bash
sudo -u hrms nano /srv/hrms/app/backend/.env.production
sudo chmod 600 /srv/hrms/app/backend/.env.production
```

```ini
NODE_ENV=production
API_HOST=127.0.0.1
API_PORT=4200
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>/?retryWrites=true&w=majority
MONGODB_DB=delta_hrms
# The HRMS's address, as people open it (Vercel's): the API accepts changes from there only.
WEB_ORIGIN=https://hrms.your-company.com
# Vercel and Caddy stand in front of the API: two proxies.
TRUST_PROXY=2
PROXY_SECRET=<the secret you made>
SESSION_DAYS=30
# Recommended: photos and CVs in the R2 bucket (all four, or none).
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=
```

| Setting | What it is |
|---|---|
| `API_HOST=127.0.0.1` | The API listens on the VPS itself only: Caddy is the one way in |
| `WEB_ORIGIN` | The address people open. A change (sign-in, a leave request) from any other site is refused |
| `TRUST_PROXY=2` | The visitor's address is the one Vercel saw, two proxies back. Sign-in attempts are counted per visitor, and the audit log shows it. With less, everyone would share Vercel's address |
| `PROXY_SECRET` | At least 32 characters. With it, the API answers only requests that carry it, and serves no web app of its own |

### A service that starts with the server

`/etc/systemd/system/hrms-api.service`:

```ini
[Unit]
Description=Any Items HRMS API
After=network-online.target
Wants=network-online.target

[Service]
User=hrms
Group=hrms
WorkingDirectory=/srv/hrms/app
ExecStart=/usr/bin/node --enable-source-maps backend/dist/server.js
Restart=on-failure
RestartSec=5
# The API writes nothing to disk: its log goes to the journal.
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now hrms-api
journalctl -u hrms-api -n 30
```

The log should say `Answers only requests forwarded by the web app's host (PROXY_SECRET)` and
`listening on http://127.0.0.1:4200`. Lines starting `Before going live:` name a setting to put
right.

## 3. Caddy: HTTPS in front of the API

```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg
sudo chmod o+r /etc/apt/sources.list.d/caddy-stable.list
sudo apt update
sudo apt install caddy
```

`/etc/caddy/Caddyfile`, in place of what is there:

```
{
	servers {
		# Vercel connects from many addresses it does not publish. Caddy passes on the visitor's
		# address that Vercel gives (X-Forwarded-For) instead of dropping it. Nobody else can make
		# use of this: the API refuses every request that did not come through Vercel.
		trusted_proxies static 0.0.0.0/0 ::/0
	}
}

api.your-company.com {
	reverse_proxy 127.0.0.1:4200
}
```

```bash
sudo systemctl reload caddy
```

Leave Caddy's connection settings as they are. The API keeps an idle connection open for 130
seconds, longer than Caddy keeps its own (2 minutes), so it is always Caddy that closes one, and
never sends a request down a connection the API is just closing (which Caddy would answer with
502). With another proxy in front instead, it too must let idle connections go within 130 s.

Caddy gets and renews the certificate by itself. From your own machine:

```powershell
curl.exe https://api.your-company.com/api/health
```

```powershell
curl.exe https://api.your-company.com/api/me
```

The first answers `{"ok":true,"database":"connected",…}`; the second is refused with
`This API answers only through the HRMS's web address`. Both are right.

## 4. The web app on Vercel

Do [deploy-vercel.md, section 3](deploy-vercel.md#3-the-vercel-project) (the Vercel CLI,
`vercel link`). Then the settings, for **Production**:

| Name | Value |
|---|---|
| `HRMS_API_URL` | `https://api.your-company.com`: the API's address alone, no path. With it, the build makes the web app only and forwards `/api` there |
| `PROXY_SECRET` | The same secret as on the VPS. Mark it **Sensitive** |

```powershell
vercel env add HRMS_API_URL production
```

```powershell
vercel env add PROXY_SECRET production
```

Nothing else: `MONGODB_URI`, the R2 settings and `WEB_ORIGIN` belong to the VPS. The build stops
before deploying to Production if `PROXY_SECRET` is missing. Vercel fills in the secret as it
forwards each request; it is not written into the build.

Add your domain (`hrms.your-company.com`) under **Project Settings → Domains**, then deploy:

```powershell
vercel --prod
```

**Preview deployments** get neither setting. A preview then builds the API into a function of
its own, which has no database, so it shows the sign-in page and cannot sign in. That is
deliberate: a preview never reaches the live records.

## 5. The first Admin

On the VPS:

```bash
cd /srv/hrms/app
sudo -u hrms npm run create-admin -- --env backend/.env.production
```

It says which database it will write to, then asks for the company name, the time zone, your
name, your work email and a password, which is not shown. It works only while the database has
nobody in it. Then open `https://hrms.your-company.com` and sign in.

If photos and CVs were added before the R2 settings, move them with
`sudo -u hrms npm run files-to-r2 -- --env backend/.env.production`.

## 6. Check it once it is live

1. Sign in, open **Employees** and filter the list: the filters travel in the address, so this
   shows Vercel forwards it whole.
2. On someone's page, upload a CV of 5 to 10 MB. It shows how far it has got as it goes. This
   is the one check of how big a request Vercel forwards: Vercel's documentation does not say,
   and on this machine it was only rehearsed.
3. **Audit log:** your sign-in should show your own address, not one of Vercel's. If it shows
   the same address for everyone, `TRUST_PROXY` or the Caddyfile is not as above.
4. `curl.exe https://api.your-company.com/api/me` is still refused.

## 7. Updating

On the VPS:

```bash
cd /srv/hrms/app
sudo -u hrms git pull
sudo -u hrms npm ci
sudo -u hrms npm run build -w @delta-hrms/backend
sudo systemctl restart hrms-api
```

Then deploy the web app (`vercel --prod`, or a push if the repository is connected). Update the
API first: a new web app may ask the API for something an old API does not have yet. A restart
finishes the requests in hand first, then stops (up to 10 seconds).

## Trying it on your own machine first

The same split runs locally: the built API on one port, and the Vercel build serving the web app
and forwarding `/api` to it, adding the header as Vercel would.

1. A settings file outside the repository with `NODE_ENV=production`, `API_PORT=4310`, a
   database on your own machine (`MONGODB_URI=mongodb://127.0.0.1:27017`,
   `MONGODB_DB=delta_hrms_rehearsal`), `WEB_ORIGIN=http://localhost:4400`, `TRUST_PROXY=1` (there
   is no Caddy) and a `PROXY_SECRET`. Fill that database with `npm run seed` using the same two
   MongoDB settings.
2. Build both halves. Plain `http://` is let through for an address on this machine only:

```powershell
npm run build
```

```powershell
$env:HRMS_API_URL = 'http://127.0.0.1:4310'; npm run build:vercel; Remove-Item Env:HRMS_API_URL
```

3. Start the API with that file's settings in one terminal, and the web app in another. Both
   read the same file (`vercel:local` takes `PROXY_SECRET` from it):

```powershell
node --env-file=C:\Users\<you>\hrms-rehearsal.env backend/dist/server.js
```

```powershell
npm run vercel:local -- --env C:\Users\<you>\hrms-rehearsal.env
```

Open http://localhost:4400.

## Security, in addition to [deploy-vercel.md](deploy-vercel.md#security-what-is-already-in-place)

- **One way in:** the API listens on 127.0.0.1, Caddy is the only thing that reaches it, the
  firewall lets in only SSH and HTTPS, and the API refuses whatever did not come through Vercel.
  The secret is compared in constant time and never written to a log or an answer.
- **The visitor's address can't be faked:** only a request that came through Vercel is answered,
  and Vercel sets the forwarded address itself.
- **Atlas accepts the VPS alone**, once Network Access names its address.
- **Keep the server patched:** `sudo apt update && sudo apt upgrade` regularly, or turn on
  Ubuntu's unattended security upgrades. Log in to SSH with a key, not a password.
- **The secret can be changed** at any time: a new value on the VPS (then restart the service)
  and on Vercel (then redeploy). Between the two, the API refuses what Vercel forwards.

## Not verified

These were rehearsed on one machine with stand-ins for Vercel and the VPS, not on Vercel itself:

- That Vercel fills in `$PROXY_SECRET` in the forwarding rule from the project's settings. This
  is how Vercel's documentation shows it for `vercel.json`; the build writes the same rule into
  the Build Output API's `config.json`, which uses the same format. If it does not, every page
  says "This API answers only through the HRMS's web address".
- That Vercel passes the query string and request bodies over 4.5 MB on to the VPS. Its
  documentation does not say either way; section 6 checks both.
- Caddy's settings follow Caddy's documentation; they were not run here.
