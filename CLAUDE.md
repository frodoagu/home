# Repository guide

Agu's home-lab **GitOps** repository: Helm charts + ArgoCD `Application`s for
services running on a Raspberry Pi with **k3s**. Mostly Kubernetes/Helm
manifests; the exceptions are `images/`, build contexts for CI-built images
(incl. `home-site/`, the agu.com.ar landing SPA source — see below), and `esphome/`, ESP32 firmware
configs flashed out-of-band (not deployed by ArgoCD). The README has the full operator
runbook (fresh-Pi setup, secrets, DNS); this file is the orientation for editing.

## Layout

```
apps/                ArgoCD Application manifests (App-of-Apps). One file per workload.
  root.yaml          Root app — points at apps/ itself; `kubectl apply -f` this once to bootstrap.
  <name>.yaml        One Application per chart, all in namespace `argocd`.
charts/              Helm charts, one dir per service. Each app/<name>.yaml -> charts/<name>.
  argocd/            ArgoCD itself (app-of-apps deploys ArgoCD from here). Google login via bundled Dex/OIDC;
                     the local `admin` account is disabled (`admin.enabled: "false"`) so sign-in is Google-only.
  traefik-config/    Configures the k3s-BUNDLED Traefik via HelmChartConfig (does NOT install it). Targets kube-system.
                     Also ships the dashboard IngressRoute + auth middlewares (google-auth ForwardAuth,
                     dashboard-auth basic-auth fallback), the www→apex redirect, a configmaps
                     ClusterRole for Traefik and the gateway-api-crd HelmChartConfig (see gotchas).
  oauth2-proxy/      Google OAuth2 ForwardAuth backend (wrapper chart over upstream). Backs the
                     `google-auth` Traefik middleware that gates the dashboard. Host: auth.agu.com.ar.
  home-assistant/    Home Assistant + Google Assistant integration. The ONLY private service not behind
                     google-auth (its own login stays, so the mobile app / Google Assistant webhook keep
                     working); a Traefik rateLimit on /auth/* throttles login brute-force (see gotchas).
                     Also runs the Matter controller HA's matter integration drives (matterjs-server,
                     templates/matter-server.yaml), localhost-only, fabric in HA's PVC,
                     and the Thread border router it reaches Thread devices through
                     (openthread/border-router + an ESP32-C6 radio on USB, templates/otbr.yaml).
  cloudflare-ddns/   Dynamic DNS updater.
  agu-spa/         nginx serving the agu.com.ar SPA from the GHCR image (digest pinned by Image Updater).
  psy-sampler/       nginx serving the psy.agu.com.ar psytrance layer sampler (images/psy-sampler → GHCR,
                     digest pinned by Image Updater). Public, no google-auth, no pull secret (the GHCR
                     package must be public). Also deploys its cloud-save API (images/psy-sync) as a
                     separate Deployment + PVC behind /api/. No SPA fallback: unknown paths are real
                     404s (public/404.html). See docs/psy-sampler.md + gotchas.
  psy-sampler-previews/  PR previews: an ApplicationSet (pull-request generator, label `psy-preview`)
                     rendering charts/psy-sampler from each PR's branch at pr-<n>-psy.agu.com.ar
                     (google-auth, no cloud save), plus its locked-down AppProject + shared
                     namespace. See docs/psy-sampler.md#pr-previews + gotchas.
  argocd-image-updater/  Argo CD Image Updater (wrapper chart) + one ImageUpdater CR per CI-built image
                     (agu-spa, psy-sampler + psy-sync, origin-firewall).
  monitoring/        VictoriaMetrics k8s-stack + blackbox (wrapper chart). Grafana at grafana.agu.com.ar
                     (google-auth gated), Telegram alerts, RPi temp/throttle, uptime/TLS probes,
                     Pi-hole stats (pihole-exporter → "Pi-hole — DNS" dashboard),
                     Home Assistant entity state (HA's `prometheus` package, scraped with a
                     token SealedSecret → "Home Assistant — Estadísticas" dashboard, in Spanish).
                     Every dashboard has a "Deploys" annotation from Argo CD's sync counter
                     (VMPodScrape on the application controller; docs/monitoring.md#deploy-annotations).
                     Custom dashboards are JSON under charts/monitoring/dashboards/ (globbed into one
                     ConfigMap; bundled defaultDashboards are off). Also provisions the VictoriaLogs
                     Grafana datasource (see victoria-logs below). See docs/monitoring.md.
                     Cloudflare usage/charges: a 12 h CronJob pushes cloudflare_* gauges into
                     vmsingle (R2 vs its free tier, paid plans) → cloudflare.billing alerts.
  pihole/            Pi-hole DNS ad-blocker + DHCP server (hostNetwork). UI at pihole.agu.com.ar (google-auth).
  victoria-logs/     VictoriaLogs single + bundled Vector collector (wrapper chart). Cluster-wide log DB;
                     UI (vmui) at logs.agu.com.ar (google-auth) + queryable from Grafana. SD-friendly retention.
                     Vector GeoIP-tags Traefik access logs (log.client_country, DB-IP Lite; docs/monitoring.md#geoip).
  sealed-secrets/    Bitnami Sealed Secrets controller, VENDORED from the upstream release manifest
                     (its Helm repo 404s). In kube-system as `sealed-secrets-controller` (kubeseal zero-flag).
  homepage/          gethomepage dashboard/start page at dash.agu.com.ar (google-auth). k8s service
                     discovery + cluster resource widget via RBAC.
  origin-firewall/   Cloudflare-only origin firewall: a privileged hostNetwork DaemonSet (kube-system)
                     that programs a host nftables table dropping direct-to-public-IP hits on 80/443
                     (accepts only Cloudflare + LAN/cluster). Runs a prebuilt image (images/origin-firewall
                     → GHCR, digest pinned by Image Updater). See docs/origin-firewall.md + gotchas.
  shelly-config/     Declarative config for the LAN Shelly relays, reconciled onto them over their
                     local RPC by a CronJob (self-heal) + PostSync hook Job (apply a git change now).
                     Deploys NO device: it ships sys + switch settings (values.yaml) and mJS scripts
                     (scripts/*.js, incl. the outdoor-lights gang). See docs/shelly.md + gotchas.
  shelly-proxy/      External access to the Shelly relays at shelly.agu.com.ar (google-auth). An nginx
                     pod serves a small self-hosted control panel AND reverse-proxies one PathPrefix
                     per device (/escalera, /principal) to that device's LAN HTTP RPC. Does NOT link the
                     device's native UI (it hardcodes ws:// → dead behind HTTPS); the panel speaks the
                     same-origin RPC instead. Separate from shelly-config. See docs/shelly.md + gotchas.
  wg-easy/           WireGuard VPN out through the home IP, running OUR FORK (ghcr.io/frodoagu/wg-easy,
                     github.com/frodoagu/wg-easy feat/per-user-clients: per-user device ownership +
                     OAUTH_ADMIN_EMAILS; digest pinned by Image Updater). Endpoint wg.agu.com.ar:51820/udp
                     (DNS-only record, router forward), admin UI at vpn.agu.com.ar behind wg-easy's OWN
                     Google sign-in (not google-auth), users added by scripts/vpn-user.sh so their
                     emails stay out of git. Pod network + nf_tables. Prometheus metrics (in-cluster only:
                     the IngressRoute doesn't route /metrics) → "WireGuard — VPN" dashboard.
                     See docs/vpn.md + gotchas.
  backups/           restic CronJobs → one repo in the Cloudflare R2 bucket agu-backups. One CronJob
                     per `targets` entry, IN the target's namespace (wg-easy DB via VACUUM INTO; the
                     newest Home Assistant nightly backup tar). backup-r2 sealed once per namespace.
                     See docs/backups.md.
images/              Dockerfiles + build contexts for CI-built container images (one dir per image).
  home-site/         The agu.com.ar landing SPA (Vite + React + Tailwind) AND its Dockerfile.
                     Public apps (src/apps/registry.jsx `apps`: in-app tools, or an `href` to an
                     app on its own subdomain like psy.agu.com.ar) + a private section of external
                     links (`privateLinks`) gated by client-side Google sign-in (src/auth/).
                     Pure logic lives in plain .js modules next to each component (mandelbrot.js,
                     neutralCurrent.js, auth.js) and is unit-tested with Vitest (*.test.js[x]).
                     Fractal Lab (src/apps/fractal-lab/, /app/fractal-lab, formerly /app/mandelbrot:
                     agu-spa 301s it) has tabs as registry `modes` (/app/<slug>/<mode>): 2D
                     (WebGL2 float32 while gpuFits(), then the CPU in doubles), 3D (Mandelbulb
                     explorer + flights through the show's scenes), Visuales (the music show,
                     moved here from psy-sampler; Trance Lab opens it in a window and feeds it
                     by postMessage) and Ajustes. See docs/fractal-lab.md.
                     Prerendered per route at build (scripts/prerender.js, metadata in src/seo.js):
                     nginx serves app/<slug>.html (its app/<slug>.md twin to `Accept: text/markdown`)
                     and real 404s, no SPA fallback.
                     CI: .github/workflows/site-test.yml runs tests+build on PRs/pushes;
                     site.yml builds ghcr.io/frodoagu/home-site:latest (arm64); Argo CD Image
                     Updater then pins the digest into charts/agu-spa/values.yaml via git.
  psy-sampler/       Trance Lab (formerly Psy Layers DAW) at psy.agu.com.ar, a live music DAW (Vite + vanilla JS,
                     Web Audio, no runtime deps) AND its Dockerfile. One page per language for search
                     engines (/es/ /en/ /pt/ /fr/ + `/` as x-default, hreflang; src/seo.js + the
                     seo-pages plugin in vite.config.js, text in each dictionary's `seo`/`about`;
                     each page's index.md twin goes to `Accept: text/markdown`): the
                     address's language wins over the saved one, and a language change moves the address. Pure logic in src/audio/{timing,patterns,music}.js and
                     src/selection.js; voices/engine tested against a fake AudioContext
                     (src/test/fakeAudio.js). Own devDeps (Vite 8 / Vitest 5), not home-site's.
                     Sample import in src/import/ (own WAV/AIFF/CAF/AU decoders, zip, SoundFont,
                     Ableton/SFZ/REAPER references), fixtures from src/test/audioFiles.js;
                     a .mid's notes go into a piano roll (src/import/midi.js, ⬆ MIDI).
                     ✨ AI (src/planner.js + src/ai.js): Chrome's Prompt API, an LM Studio
                     endpoint or the listener's own OpenAI/Anthropic/Gemini API key plans
                     the autopilot's next section, called from the listener's browser.
                     Complexity (planner.js LEVELS): low = short prompt for Nano, mid =
                     default, high = also each sound's insert/echo (dress.js TWEAKS),
                     max = high + each sound's ROLE and the user's own description
                     of it (ws.descriptions, the editor's "Para la IA" field).
                     🌀 Visuals: opens Fractal Lab's Visuales tab on agu.com.ar in a window
                     (src/visuals/launch.js) and posts it engine.listen() events + levels
                     through window.opener (src/visuals/feed.js); the show's code lives in
                     home-site. /visuals.html 301s there.
  psy-sync/          Cloud save for psy.agu.com.ar (Bun + bun:sqlite, no deps) AND its Dockerfile:
                     any Google account signs in (ID token verified server-side, own HMAC
                     cookie), one opaque JSON workspace + the user's uploaded audio samples
                     (SQLite BLOBs, capped per file/account/total) per user on a PVC. Deployed by
                     charts/psy-sampler (sync.*). `bun test`. See docs/psy-sampler.md.
                     /metrics on :9787 (in-cluster only) → "psy-sampler — Cloud save"
                     dashboard + psy-sampler.sync alerts (docs/monitoring.md).
  origin-firewall/   Firewall base image (Debian + nftables/curl) → GHCR.
.github/workflows/   CI. site-test.yml (Vitest+build) and site.yml (SPA image build) for images/home-site/;
                     origin-firewall-image.yml builds images/origin-firewall → GHCR (arm64);
                     psy-sampler-test.yml (lint+Vitest+build) and psy-sampler-image.yml (arm64 → GHCR)
                     for images/psy-sampler/;
                     psy-sync-test.yml (bun test) and psy-sync-image.yml (arm64 → GHCR) for images/psy-sync/;
                     psy-sampler-preview.yml builds a same-repo PR's image (pr-<n>-<sha8>) and labels it;
                     release.yml (auto semver tag+release from Conventional Commits on push to main)
                     and pr-lint.yml (Conventional-Commit PR-title gate). See "Commit & release conventions".
esphome/             ESP32 firmware configs (ESPHome YAML) flashed to devices out-of-band — NOT a
                     Kubernetes workload, so no chart/ArgoCD app. saeco-lirika.yaml controls a Saeco
                     Lirika coffee machine (see docs/cafetera-saeco-lirika.md); ble-proxy.yaml is a
                     Bluetooth proxy that relays the BLE devices out of the Pi's range — the Mopeka
                     gas sensor and the BTHome thermometers (docs/home-assistant.md#ble-proxies).
                     Secrets via !secret (secrets.yaml gitignored; secrets.yaml.example is the
                     template) — one api_key/ota_password pair per device.
scripts/             CLIs run BY HAND from a workstation — not deployed, not called by any chart.
                     Usage + examples in scripts/README.md. candyctl.py drives the Candy
                     washer-dryer's local API (docs/lavarropas-candy.md §8); it refuses to
                     transmit without --yes. phrase_cues.py reads rekordbox's master.db
                     (pyrekordbox, read-only) and writes a rekordbox.xml with hot cues N bars
                     before each phrase change, imported by hand. xiaomi_home_names.py writes
                     English names for a Xiaomi Home device with placeholder translations
                     (the front-door lock) into HA's .storage.
docs/                Long-form guides (e.g. Google Assistant setup). k3s itself is upgraded by
                     hand over SSH, one minor at a time: docs/k3s.md.
kubeconfig           Cluster kubeconfig (gitignored secrets live out-of-band).
```

## How it fits together

- **App-of-Apps**: `apps/root.yaml` syncs the whole `apps/` dir. Every other
  `apps/*.yaml` is an `Application` that deploys one chart in `charts/`. Adding a
  service = add `charts/<name>/` + `apps/<name>.yaml`; ArgoCD auto-syncs.
- **Ingress**: the Traefik bundled with k3s. Charts expose themselves with a
  Traefik **`IngressRoute`** (`apiVersion: traefik.io/v1alpha1`), `entryPoints: [websecure]`,
  and `tls.certResolver: letsencrypt`. HTTP→HTTPS redirect is global (no HTTP route needed).
- **TLS**: Let's Encrypt via ACME **DNS-01** through Cloudflare (configured in
  `charts/traefik-config`). Hostnames are under `agu.com.ar`.
- **Auth (Google sign-in)**: two independent paths, both using the same Google
  OAuth client. (1) The **Traefik dashboard** (`traefik.agu.com.ar`) is gated by
  the `google-auth` Traefik **ForwardAuth** middleware → `oauth2-proxy`
  (`auth.agu.com.ar`); a `google-auth-signin` `errors` middleware turns 401/403s
  into a sign-in redirect. The session cookie is scoped to `.agu.com.ar`, so one
  sign-in covers all subdomains; authorization is an explicit email allowlist
  (the `oauth2-proxy-allowed-emails` SealedSecret, `authenticatedEmailsFile.template`),
  NOT `--email-domain`. (2) **ArgoCD** logs in via its bundled **Dex/OIDC**
  (`charts/argocd/values.yaml`); its local `admin` account is disabled
  (`admin.enabled: "false"`), so Google is the only sign-in and the Google
  account ID must be mapped to `role:admin`. **No email in git**: the repo is
  public, so allowlists are a SealedSecret (oauth2-proxy), Google account IDs
  (Argo CD RBAC, the site's `ALLOWED_SUBJECTS`) or a database (wg-easy users).
  **wg-easy** (`vpn.agu.com.ar`) has its own Google sign-in and is NOT behind
  google-auth either, so VPN-only users don't get the dashboards. **Home Assistant** is deliberately NOT behind
  google-auth (the mobile app / Google Assistant webhook need direct access) —
  it keeps its own login, fronted by a Traefik `rateLimit` on `/auth/*`
  (`charts/home-assistant`). The site's `privateLinks` use a separate,
  purely client-side Google sign-in (`images/home-site/src/auth/`) — unrelated to oauth2-proxy.
- **Secrets** (Cloudflare tokens, Google OAuth for oauth2-proxy + ArgoCD Dex +
  wg-easy, Google HomeGraph SA, dashboard basic-auth fallback, `ghcr-creds`,
  `git-creds`, the R2/restic `backup-r2`, the oauth2-proxy allowlist) are
  committed ENCRYPTED as `SealedSecret`s next to the chart that uses them
  (`templates/<name>-sealed.yaml`); never in plaintext. The `sealed-secrets`
  controller (kube-system) decrypts them, and only this cluster's key can, so
  that key's off-Pi backup is what makes the repo reproducible. Mint the
  plaintext with `kubectl create secret … --dry-run=client -o yaml | kubeseal`.
  Full list in `docs/secrets.md`.
- **SPA image auto-updates**: CI builds `images/home-site/` → `ghcr.io/frodoagu/home-site:latest`;
  the `ImageUpdater` CR (in `charts/argocd-image-updater`) pins its digest into
  `charts/agu-spa/values.yaml` via git write-back. Same for `images/psy-sampler/`
  → `charts/psy-sampler` and `images/origin-firewall/` → `charts/origin-firewall`.
  The v1.x Image Updater controller only reconciles `ImageUpdater` CRs — NOT
  Application annotations.
- **Instant sync**: a GitHub push webhook → `argocd.agu.com.ar/api/webhook`
  refreshes apps on push, HMAC-checked against the sealed `argocd-webhook-github`
  secret; otherwise ArgoCD polls ~3 min.
- **Releases**: every change lands via **squash-merge of a Conventional-Commit
  PR title** (`pr-lint.yml` enforces it). On push to `main`, `release.yml`
  derives the next semver tag (`feat:`→minor, `fix:`→patch, `BREAKING CHANGE`→major)
  and publishes a GitHub release. Tags are bookkeeping only — nothing deploys off
  them. See "Commit & release conventions".

## Chart conventions (match these when adding/editing a chart)

- Standard Helm scaffold: `Chart.yaml`, `values.yaml`, `templates/` with
  `_helpers.tpl` (name/fullname/chart/labels/selectorLabels), `deployment.yaml`,
  `service.yaml`, `ingress.yaml` (IngressRoute), `NOTES.txt`.
- **Wrapper charts** (`oauth2-proxy`, `argocd-image-updater`, `argocd`, `monitoring`,
  `victoria-logs`) don't have their own `deployment.yaml`: they declare the real chart as a
  `Chart.yaml` dependency, forward config under a sub-key in `values.yaml`, and add
  only their own templates (IngressRoute, CRs, ConfigMaps). Run `helm dependency
  build charts/<name>` before templating locally. The fetched `charts/*/charts/`
  and `Chart.lock` are gitignored and NOT committed — ArgoCD resolves dependencies
  from the upstream repos at sync time.
- Helper template names are namespaced per chart: `{{ include "<chart>.fullname" . }}`.
- **Pin image tags** explicitly in `values.yaml` (no `latest`/`stable`); keep
  `Chart.yaml` `appVersion` in sync. Image ref pattern:
  `"{{ .Values.image.repository }}:{{ .Values.image.tag | default .Chart.AppVersion }}"`.
- Ingress block shape: `ingress.{enabled, host, certResolver: letsencrypt, middlewares: []}`.
- `resources` requests/limits are tuned small for the RPi.
- `maintainers: [{name: frodoagu}]`, `repoURL: git@github.com:frodoagu/home.git`.

## Application conventions (`apps/*.yaml`)

- Copy an existing app: `namespace: argocd`, `resources-finalizer`, `project: default`,
  `targetRevision: HEAD`, automated prune + selfHeal, `CreateNamespace=true`.
- **Labels — all three required**, values from the README table
  ("Application labels & info"): `agu.com.ar/category`, `agu.com.ar/exposure`
  (internet attack surface: `public` / `own-auth` / `google-auth` / `internal`),
  `agu.com.ar/blast-radius` (`lan` / `platform` / `app`). They're for humans;
  nothing selects on them — the ImageUpdater CRs match by `namePattern`. Don't
  add `app.kubernetes.io/instance`: it's ArgoCD's legacy tracking label (3.x
  tracks by annotation, but a label-tracking switch would make it collide).
- **`spec.info`**: always a `Description`; a `Docs` URL when a doc exists; an
  `Image` line for CI-built images pinned by Image Updater. Values double-quoted.
- `link.argocd.argoproj.io/external-link` annotation for each app with a UI; extra
  URLs go in further `link.argocd.argoproj.io/<name>` keys (see `apps/monitoring.yaml`).
- A new hostname or doc → keep `exposure` and the `Docs` entry in step.

## Per-chart gotchas (hard-won — don't re-investigate)

- **root — controller-added delete-hook finalizers.** Argo CD (3.6 here) maps
  Helm `pre-delete`/`post-delete` hooks to PreDelete/PostDelete and, for any
  child app that renders one, adds `{pre,post}-delete-finalizer.argocd.argoproj.io`
  (+ `/cleanup`) to that Application. Today that's `monitoring`: the k8s-stack
  turns on `victoria-metrics-operator.crds.cleanup` (a pre-delete Job that
  removes VM* CRs before the operator goes). Those entries aren't in git, so
  `apps/root.yaml` ignores them via `jqPathExpressions` and syncs with
  `ApplyOutOfSyncOnly=true`. A full apply would swap each `finalizers` list for
  git's and strip them, and the controller would put them back.
  `RespectIgnoreDifferences=true` does NOT preserve them: its
  `restoreNonIgnoredFields` resets a list to the git value when only live holds
  the ignored entries. Don't add these finalizers to `apps/*.yaml` either: the
  controller owns them and removes them once the hook is gone.
- **root — sync waves don't stage a multi-chart commit.** Every child app has
  its own automated sync, so a commit that only touches `charts/` syncs them all
  at once and root never runs (it only syncs `apps/`). What overloads the Pi on
  such a commit is the SD card, not CPU or memory: parallel image pulls unpack
  together, the card sits at 100 % busy, the API server stalls, probes time out
  in untouched pods and controllers lose their leader lease. The fix is
  host-side, `serialize-image-pulls=true` in `/etc/rancher/k3s/config.yaml`
  (README step 3), not in git.
- **argocd — the webhook's `$argocd-webhook-github:secret` resolves only at
  argocd-server start.** When the referenced Secret shows up while the server
  runs (the sync that adds it, a fresh cluster, a re-seal), the webhook handler
  keys the HMAC on the literal `$argocd-webhook-github:secret` text, which is
  in git, so anyone can sign. `kubectl -n argocd rollout restart
  deploy/argocd-server` after it appears. Check: an unsigned POST to
  `/api/webhook` gets 400 and a GitHub ping (`gh api -X POST
  repos/frodoagu/home/hooks/<id>/pings`) gets 200.
- **monitoring — the `VMRule` sits OutOfSync forever without `ignoreDifferences`.**
  The VMRule CRD schema defaults `record` (and `alert`) to `""`, so the API
  server stamps `record: ""` onto every alerting rule and the live object cannot
  match the manifest; selfHeal never closes it, because applying does not remove
  a server-side default. `apps/monitoring.yaml` drops the field via a
  `jqPathExpressions` `select(.record == "")`, so a real recording rule still
  diffs. Argo CD 3.6 diffs `ServerSideApply=true` apps (this one and
  `sealed-secrets`) server-side, which hides it as well, so the rule only matters
  if the app opts out with `ServerSideDiff=false`. See docs/monitoring.md.
- **monitoring — Grafana restarts on every commit without a pinned admin Secret.**
  With no `adminPassword`/`admin.existingSecret` the Grafana chart mints a
  `randAlphaNum` password on every render (Argo CD doesn't run `lookup`), and the
  Deployment's `checksum/secret` annotation turns that into a rollout. Argo CD
  re-renders on every new git revision, so ANY commit to the repo restarted the
  ephemeral Grafana. `grafana.admin.existingSecret: grafana-admin` (SealedSecret)
  fixes it. Check with two `helm template` runs + `diff`: the only remaining churn
  is the vm-operator webhook's `genCA` cert, which rolls no pod. It would still
  sync the app on every commit (an extra "Deploy: monitoring" line on the
  dashboards), so `apps/monitoring.yaml` ignores the Secret's `data` and the
  webhooks' `caBundle`.
- **monitoring — Grafana datasources/plugins.** The VM k8s-stack provisions
  datasources via `victoria-metrics-k8s-stack.defaultDatasources` (it renders a
  `grafana_datasource`-labelled ConfigMap that the Grafana sidecar imports), NOT
  Grafana's native `grafana.additionalDataSources` (that key silently renders
  nothing here). Add custom datasources under `defaultDatasources.extra` (a list
  of full datasource objects, tpl-rendered). There's a built-in
  `defaultDatasources.victorialogs`, but it only auto-derives a URL when the
  stack deploys VL itself — we run VL separately, so we use `extra` with an
  explicit `url`. Grafana plugins go under `grafana.plugins`; the VictoriaLogs
  datasource plugin `victoriametrics-logs-datasource` is signed and fetched from
  grafana.com at pod start (needs egress).
- **monitoring — pihole-exporter can make a dead Pi-hole look alive.** When the API
  is unreachable, eko/pihole-exporter serves the LAST values with a 200, so `up`
  and `pihole_status` stay 1. Don't alert on them. It reads `192.168.0.100:8080`:
  the public host is behind google-auth, and a password-less Pi-hole (2026.10+)
  401s any `Host` that isn't one of its own names, the Service name included.
  It runs as its own Deployment rather than a sidecar because Pi-hole is
  hostNetwork, so a sidecar's :9617 would be open to the whole LAN. It needs no
  password while Pi-hole's login is off. If that login is turned on, the
  exporter needs a copy of the Secret in `monitoring`
  (`piholeExporter.passwordSecret`). See docs/monitoring.md#pi-hole-metrics.
- **monitoring — alert under-voltage from the kernel log, not the `vcgencmd` bits.**
  Real dips last 2-10 s: `under_voltage_now` (30 s poll) reads 0 through them, and
  `under_voltage_occurred` catches them but sticks until reboot, so an alert on it
  repeats forever and a later dip changes nothing. `RPiUnderVoltageOccurred` reads
  `node_rpi_under_voltage_last_seconds` (last dip in dmesg) instead. Its 3 h window
  stays under Alertmanager's 4 h `repeat_interval`, or one dip sends several
  messages. See docs/monitoring.md#under-voltage.
- **monitoring — HA's automation counter is NOT a run count.**
  `homeassistant_automation_triggered_count_total` goes up on every state write of
  the automation: 2 per run (start, then end as `current` goes 1 → 0), plus 1 on
  every HA start. Count runs as `increase((counter - 1)[…:1m]) / 2` (the `- 1`
  makes a restart count as 0). Don't turn off `requires_auth` to drop the token:
  HA is hostNetwork and public via home.agu.com.ar, so `/api/prometheus` would
  expose presence data. See docs/monitoring.md#home-assistant-metrics.
- **victoria-logs.** The upstream `victoria-logs-single` chart bundles a **Vector**
  agent (`vector.enabled: true`, DaemonSet) whose elasticsearch sink is
  auto-wired to the server when both are enabled — no manual endpoint needed.
  `server.fullnameOverride: victoria-logs` gives a stable Service `victoria-logs:9428`
  (named port `http`) for the IngressRoute and the Grafana datasource URL
  `http://victoria-logs.victoria-logs.svc.cluster.local:9428`. SD-card friendly:
  bound BOTH `server.retentionPeriod` and `server.retentionDiskSpaceUsage`.
- **sealed-secrets.** Its canonical Helm repo `bitnami-labs.github.io/sealed-secrets`
  **404s** (post-2025 Bitnami/Broadcom catalog changes), so this chart is NOT a
  wrapper — it **vendors** the upstream release `controller.yaml` into
  `templates/controller.yaml`. Only image/`imagePullPolicy`/`resources`/`revisionHistoryLimit`
  are parameterized; controller + CRD + RBAC + Services stay verbatim in kube-system
  with name `sealed-secrets-controller` (so kubeseal needs no flags). The image
  `docker.io/bitnami/sealed-secrets-controller:<ver>` is still published (it's
  maintained by the sealed-secrets project, NOT the Bitnami app catalog → not hit
  by the bitnamilegacy migration). To bump: re-fetch
  `…/releases/download/v<X.Y.Z>/controller.yaml`, re-apply the same 4 edits, sync
  `appVersion`. Back up the controller key (Secret labelled
  `sealedsecrets.bitnami.com/sealed-secrets-key`) — losing it = unrecoverable.
- **homepage.** v1.x validates the request `Host` header, so set
  `HOMEPAGE_ALLOWED_HOSTS` (built from `ingress.host`) AND use **TCP** probes —
  HTTP probes fail because the kubelet sends the pod IP as Host. `LOG_TARGETS=stdout`
  avoids writing to the read-only `/app/config` ConfigMap mount. Config files
  (settings/services/widgets/bookmarks/kubernetes/docker.yaml) are rendered from
  `config.*` values via `toYaml`. Traefik IngressRoutes aren't auto-discovered
  like k8s Ingresses, so services are listed statically in `values.yaml`.
- **home-assistant — rate-limit source IP.** All traffic is proxied through
  Cloudflare (`proxied: true`), so Traefik sees a Cloudflare edge IP as the peer.
  The HA login `rateLimit` middlewares therefore key on the real client IP via
  `sourceCriterion.requestHeaderName: Cf-Connecting-IP` (`rateLimit.clientIPHeader`);
  keying on the peer IP would lump every visitor into one shared bucket. This
  trusts that header — sound only while the origin is reachable exclusively via
  Cloudflare. The tight limit is scoped to a dedicated `/auth/*` route (longer
  rule → Traefik prefers it); the catch-all gets a generous volumetric cap.
- **origin-firewall — why a DaemonSet, not a Traefik middleware.** k3s klipper
  `svclb` SNATs every external connection to the node CNI bridge (`10.42.0.1`)
  before Traefik sees it, so at Traefik, Cloudflare and a direct-IP attacker are
  indistinguishable and the CF headers are attacker-forgeable — no `IPAllowList`
  can block direct hits. The firewall instead runs on the host at nftables
  `prerouting priority -300` (before klipper's dstnat -100), where the real source
  IP is still visible; a privileged hostNetwork DaemonSet programs it (own
  `inet origin_fw` table, only touches tcp/80,443 + udp/443 so SSH/6443/DNS are
  safe; the udp/443 `quic_filter` chain is LAN-only — see the next bullet). Effectiveness
  hinges on the ROUTER preserving the source IP on port-forward — verify via the
  rule counters (docs/origin-firewall.md); if it SNATs, filter at the router.
- **pihole — LAN addressing: a static block, and `.lan` names instead of hardcoded
  IPs.** `192.168.0.0/24` is split so the halves never meet: `.10-.99` static
  reservations (one decade per device class — `.1x` ESPHome/BLE, `.2x` Shelly,
  `.3x` Broadlink, `.4x` electrodomesticos, `.5x` TVs, `.6x` WiZ lights, `.7x`
  computers, `.8x` phones, `.9x` door locks), `.100` the Pi (static on the
  host, NOT a reservation), `.101-.149` headroom, `.150-.250` the dynamic pool. dnsmasq
  would keep a reservation out of the pool even if it sat inside it — the split
  is for legibility, not correctness. Laptops and phones randomize their Wi-Fi
  MAC by default, so a reservation only sticks once the device uses its real
  MAC (docs/pihole.md#random-macs-laptops-phones). Pi-hole also serves the
  reservations as DNS under `dns.domain` (`lan`), so `lavarropas.lan` resolves
  from the reservation and consumers can stop hardcoding IPs. **Pods can't
  resolve that by default** (CoreDNS forwards to the node's upstream, not to
  Pi-hole) — `dns.clusterForwarding` renders the `coredns-custom` ConfigMap that
  k3s's CoreDNS already mounts as an optional volume, adding a `lan:53 { forward
  . 192.168.0.100 }` block with no change to the k3s-managed Corefile. TWO
  consumers deliberately keep raw IPs: `shelly-proxy`'s nginx (a literal
  `proxy_pass` resolves at STARTUP, so an unresolvable name = pod refuses to
  start) and `scripts/luces-afuera.js` (runs on the Shelly; it exists to survive
  HA and the Pi being down). Renumbering a device is never just a `values.yaml`
  edit — Broadlink, webOS, WiZ and ESPHome are config-flow integrations whose host
  lives in HA's `/config/.storage`, unreachable from git. See docs/pihole.md.
- **host — a router power-cut takes the node IP away unless NetworkManager ignores
  carrier.** With `eth0` down, NM deactivates `static-eth0` and removes
  `192.168.0.100`, the API server's endpoint and every hostNetwork pod's address:
  pods get `network is unreachable`, hostNetwork pods crash-loop and Grafana shows
  a hole while the Pi is up. `/etc/NetworkManager/conf.d/eth0-ignore-carrier.conf`
  (`ignore-carrier=yes`) keeps it. It's host-side, not in git
  (docs/pihole.md#keep-the-ip-when-the-router-is-off-ignore-carrier).
- **traefik-config + pihole — split-horizon DNS must also cover the HTTPS (SVCB)
  record.** Pi-hole's `localRecords` are hosts-file entries, so they override
  A/AAAA only; forwarded, the type-65 query gets Cloudflare's answer with an
  `ech=` config (public name `cloudflare-ech.com`). Chromium on Windows uses it,
  sends that outer SNI to the Pi, gets `TRAEFIK DEFAULT CERT` →
  `ERR_ECH_FALLBACK_CERTIFICATE_INVALID`. So `dns.localHttpsRecord` serves
  `1 . alpn="h3,h2"` locally per host (dnsmasq `dns-rr`, via
  `FTLCONF_misc_dnsmasq_lines`). It still advertises h3, so Traefik must serve
  QUIC (`http3.enabled` → `--entryPoints.websecure.http3`, adds udp/443 to the
  LB Service) or Chromium fails with `ERR_QUIC_PROTOCOL_ERROR`. Don't suppress the
  record instead: a global dnsmasq `filter-rr=65` kills ECH LAN-wide, and a scoped
  `local=/home.agu.com.ar/` also swallows `_acme-challenge.home.agu.com.ar` and
  breaks that cert's DNS-01 renewal. udp/443 stays LAN-only — Cloudflare reaches
  the origin over TCP, so origin-firewall's `quic_filter` drops non-local QUIC and
  the router must not forward UDP 443. See docs/tls.md + docs/pihole.md.
- **traefik-config — Helm can't add udp/443 to an existing Traefik release.**
  Strategic-merge patches key Service ports on `port` and container ports on
  `containerPort`, so on upgrade the `websecure-http3` 443/UDP (Service) and
  8443/UDP (Deployment) entries fold into their TCP twins. The release manifest
  has them, the cluster doesn't, QUIC is refused, and browsers silently fall back
  to TCP. They were added once with `kubectl patch` (docs/tls.md), and upgrades
  leave them alone. **Never remove them through Helm** (http3 off, or
  `service.single: false`): the same merge deletes the TCP 443 port too, and HTTPS
  goes down. Reproduced in a scratch release. `http3.advertisedPort: 443` is
  required as well, or Alt-Svc advertises `:8443`.
- **traefik-config — k3s's Traefik chart drops unknown values silently, and it
  changes with every k3s upgrade.** k3s packs each chart's schema as
  `.schema.yaml`, which Helm never reads, so a key the new chart renamed is just
  ignored. Chart 42 (k3s 1.37) moved `logs.access` to a top-level `accessLog`, so
  the HelmChartConfig sets both through one YAML anchor; drop `logs` only once no
  k3s we run bundles a chart older than 42. Charts 40+ were built for Traefik 3.7
  and drop `configmaps` from Traefik's ClusterRole, which the pinned 3.8 image's
  CRD provider reads; `clusterrole-configmaps.yaml` adds it back. Before a k3s
  upgrade, render the new packaged chart with k3s's values plus ours and diff
  args, ports and RBAC (docs/k3s.md). `helmchartconfig-gateway-api-crd.yaml`
  stops k3s 1.37.3's gateway-api-crd upgrade loop (`forceConflicts: false`);
  keep its `failurePolicy: retry`, because a HelmChartConfig defaults to
  `reinstall` and reinstalling that chart deletes the Gateway API CRDs.
- **shelly-config — exactly ONE controller per wall switch.** The outdoor lights
  run `in_mode: "detached"` (the wall switch does not drive its own relay) and an
  on-device mJS script gangs the two. Do NOT also add a Home Assistant automation
  on the same `binary_sensor.…_entrada_0` inputs: two controllers both toggling
  produce intermittent, race-dependent nonsense (lights blink off and back on)
  that looks like a double input event but isn't — one actuation delivers exactly
  one `toggle`. Two more device-side traps: scripts must be **pure ASCII** (the
  device corrupts multi-byte UTF-8 on upload and then fails with a misleading
  `ReferenceError`), and `Script.PutCode` must be chunked by BYTES and **verified
  with a `Script.GetCode` readback** — a truncated upload looks like it worked.
  Full story in docs/shelly.md.
- **shelly-proxy — don't link the device's native UI behind HTTPS.** The Shelly
  Gen4 admin UI drives the device over a HARDCODED `ws://…/rpc` WebSocket
  (`"ws://"+location.host`, no `wss://` fallback), so served from `https://` it's
  blocked as mixed content and the page loads dead — no state, no toggles. The
  device's plain HTTP RPC (`GET /rpc/Switch.GetStatus`, `Switch.Set`) works fine
  through the proxy, so `charts/shelly-proxy` serves its OWN panel that speaks it
  from the SAME origin (no CORS, no mixed content, google-auth cookie just works).
  These devices have their own auth disabled (`auth_en:false`) — google-auth on
  `shelly.agu.com.ar` is the only gate in front of them from the outside.
- **home-assistant — presence is phones on Pi-hole, not GPS.**
  `packages/presencia.yaml`: `binary_sensor.fede_en_casa` is `on` while
  Pi-hole's last DNS query from `192.168.0.80` (the `celu-fede` reservation) or
  from `motorola-edge-70.lan` (the same phone on an SSID where it still
  randomizes its MAC; the newer wins) is under 30 min old (45 when that query was 00:00-08:00 or the battery is
  5-15 %: asleep or low the phone goes 30+ min silent; never away at 0-4 %, so a
  dead phone isn't a departure), and it is the ONLY presence that triggers anything (AC
  arrival, evening lamps). `binary_sensor.irupe_en_casa` (DHCP hostname
  `S22-de-Irupe.lan`, since her phone randomizes its MAC; 90 min, her Samsung
  goes ~56 min silent overnight) only feeds `binary_sensor.casa_ocupada`, the
  "somebody home" of the presence simulation and the AC schedules, so nothing
  bothers her when she minds the house. Never `zone.home`/`person`: the GPS sat
  at `not_home` for a day at home, an idle Android doesn't answer ping, and
  Pi-hole's ARP `lastSeen` lags its DNS queries by an hour. Consumers trigger on
  `off`/`on` only, so Pi-hole down (unavailable) is never an arrival. A VPN tunnel
  left on at home also counts (`custom_templates/wireguard.jinja`: last handshake
  of the phone's tunnel IP while its endpoint is the LAN or the home public IP).
  The kids'
  calendar (`packages/chicos.yaml`) is never a presence trigger (only the
  kids'-PCs Telegram alert fires on it); a marked day is a NIGHT
  (home 15:00 that day → 15:00 the next, the handover; with
  `input_boolean.clases` on, 18:00 → 13:50 around school), not a day. See
  docs/home-assistant.md#presence.
- **home-assistant — the WiZ motion sensor only exists through a lamp, and only
  while the WiZ app switches it.** The battery sensor has no Wi-Fi: it pairs to
  WiZ lamps in its WiZ app room, and the wiz integration's `occupancy` entity is
  the LAMP's on/off when the change came from the sensor (`src: pir`), created on
  the first such push. So the app rule must keep turning the lamps on and off;
  `packages/luces_bano.yaml` only re-dresses `light.lampara_bano` (brightness/
  colour by the hour) when it turns on from outside HA (no user/parent context).
  Never trigger on that occupancy entity: an off from HA or the app leaves it
  `on`, so it can't fire again until the sensor's timeout. See
  docs/home-assistant.md#bathroom-light.
- **home-assistant — a WiZ lamp can change colour while OFF.** A UDP `setPilot`
  with `"state": false` next to a `temp` stores the white and the lamp stays
  off (`getPilot` reads it back; Squire per zone and RGBW Tunable, tested).
  `light.turn_off` can't carry a colour, so `packages/luces_colores.yaml` resets
  last night's colours at 07:00 through `shell_command.wiz_enviar` (shared with
  `velador_dormitorio.yaml`). See docs/home-assistant.md#colours-back-to-white.
- **HA packages are NOT Helm-templated** (`.Files.Get` raw in
  `configmap-packages.yaml`), so no Helm value can be injected into one. A secret
  could only reach a package as an **env var** read back with HA's `!env_var` tag,
  and that tag always needs a default — without one a missing var fails the parse
  of HA's *entire* config, not just that block. Jinja shared between packages lives in
  `charts/home-assistant/custom_templates/*.jinja`, mounted at
  `/config/custom_templates` (`{% from 'curva.jinja' import ... %}`); a macro
  returns text, so pipe it through `| int`/`| float`. Shared actions are scripts
  (`avisos.yaml`, `aires_prender`, `tv_encender`); a helper script with fields
  must be hidden in the entity registry, or Google Home (`script` exposed by
  default) lists it as a scene that fails when tapped.
- **home-assistant — SmartIR's `5140` (bedroom AC) ships bad captures.** 35 of
  1344 frames have no leader (the unit ignores them; cool 25 at fan/swing `auto`
  is one) or a setpoint/fan off by one. The `smartir-codes` init container runs
  `charts/home-assistant/smartir/5140.py`, which rewrites every heat/cool/dry entry
  on the PVC from the Mitsubishi112 layout (the same one `dormitorio_led` builds).
  A HACS update of SmartIR brings the bad table back until the POD restarts (an
  in-place HA restart skips init containers). A code that "doesn't answer one
  setpoint" is a bad capture: decode the table before blaming the unit.
  See docs/home-assistant.md.
- **home-assistant — a Broadlink that doesn't answer loses the AC frame silently.**
  SmartIR sets the climate's state before the blaster takes the frame, so a
  `remote.send_command` timeout (or an unavailable remote) leaves HA showing
  `off` while the unit runs. The kitchen blaster (`.32`) drops off the network
  most. `aires_reenviar_si_fallo` (climate.yaml) catches it through
  `system_log: fire_event: true` and re-sends that unit's state; keep its
  `max_exceeded: silent`, or its own "already running" WARNING retriggers it.
  See docs/home-assistant.md.
- **HA `http:` is UI-only now** — same story as Telegram below. Since 2026.8 the
  `http` integration is a config flow: HA imports an existing `http:` block into
  `/config/.storage/http` (`yaml_migration_done: true`) and then raises a
  deprecation repair for the block still in `configuration.yaml` (dies in
  2027.2.0). So the init container no longer writes `use_x_forwarded_for` /
  `trusted_proxies` — they're UI state (Settings > System > Network) that git
  cannot set, and a fresh `/config` PVC needs them re-entered by hand or HA sees
  every request as coming from the node. See docs/home-assistant.md.
- **Telegram is UI-only now; don't try to configure it from a package.** Since
  2026.7 `telegram_bot` is `config_flow: true`, so a `telegram_bot:` block in a
  package dies with *"cannot be merged, expected a dict"* (HA's package merger
  rejects a list for a non-list integration) and the token can only live in
  `/config/.storage` — hence no `ha-telegram` Secret. The legacy `notify.telegram`
  service is also deprecated (breaks in 2026.8.0): the modern form is one **notify
  entity per chat id**, created as a config-entry *subentry* (`subentry_type:
  allowed_chat_ids`), called via `notify.send_message` with `target.entity_id`.
  That action takes **only `message`** — there is no `title`. The entity id is
  **not** a title you type in the UI: it's `<bot device name>_<chat display
  name>`, both pulled from Telegram itself (the bot's own registered name via
  `getMe()`, and the contact's Telegram display name when you add their chat id)
  — confirmed empirically on this instance, entity came out as
  `notify.afuera_telegram_gateway_fede_a` with nothing typed for either half. So
  any package calling it shares a contract with Telegram-side naming that git
  can't enforce *and* can't predict in advance — check the real entity_id in HA
  after setup instead of assuming a name. `script.avisar_telegram` in
  `packages/avisos.yaml` is the one place that names it (callers: gas.yaml,
  salud.yaml; see `docs/gas-mopeka.md`). Alertmanager's
  Telegram alerts from `charts/monitoring` go through its own bot API call, not
  through this HA entity.
- **gas Mopeka — near the bottom the sensor reports DOUBLE the real height.**
  With a short liquid column the direct echo is weak and the peak detector latches
  onto the second bounce (surface → tank floor → surface), so `tank_level` reads
  ~2× the truth — measured at 1,95-2,05× across 53 samples at ~8 % fill.
  `reading_quality` drops when it happens but is NOT a usable filter (33 % shows
  up on good and bad readings alike). `packages/gas.yaml` therefore derives
  `sensor.gas_altura`, a **trigger-based** template that compares each reading to
  its own `this.state` and rejects upward jumps of 1,4×-3× (below 3× is the double
  echo; above it is a refill, ~12×; above 300 mm everything passes because the
  direct echo dominates there). Consequence: `gas_altura` holds its last good
  value instead of going unavailable, so the dead-sensor alert must watch the RAW
  entity. Two thermal effects also move the level with no gas consumed — liquid
  expansion (heat ⇒ up, scales with liquid height) and vapour condensation
  (cold ⇒ up, scales with vapour volume) — so the sign flips as the tube empties;
  both are real: at constant mass a 20 °C swing moves the height up to 52 mm (4,8
  points of a height-based %). `gas_restante` therefore computes the TWO-PHASE
  MASS (`rho_liq(T)·a·h + rho_vap(T)·(v_tubo − a·h)`, saturated-propane
  correlations good to <1 % over 0-40 °C) and the % is `kg/45`. Two consequences:
  with zero liquid it reads ~1,6 kg of vapour (real gas, so the % floors at
  ~3,9 %), which is why the alerts are in KG (10 / 6) and not in %. The two
  cylinder constants set the scale, not the stability: `a` (cross-section) is
  CALIBRATED — 0,0748 m², solved from 80 readings on a full tube (1168 mm at
  11 °C, 2026-08-23), i.e. 31 cm equivalent diameter, and insensitive to `v_tubo`;
  `v_tubo` (water capacity, stamped on the collar) is still the ~0,108 m³ typical
  value and only moves the vapour floor. See docs/gas-mopeka.md §3-§5.
- **lavarropas Candy — the HACS integration under-reports, so a package reads the
  device directly.** The Candy simply-Fi washer-dryer talks a LOCAL HTTP API
  (`/http-read.json?encrypted=1`) whose hex-encoded JSON is USUALLY — not always —
  XOR'd with a repeating 16-char key: the firmware sometimes answers plaintext at
  the same URL, so every reader hex-decodes first and XORs only when the result
  doesn't start with `{`. XORing unconditionally turns a good reply into garbage
  and knocks out ALL the entities at once (that's the failure mode to suspect when
  everything goes unavailable together). That key is NOT a secret and is NOT in a
  SealedSecret: it is recoverable
  from ~400 bytes of the device's own response (autocorrelation → period 16, then
  a per-column printable-ASCII constraint), and the integration is config-flow
  only so there'd be nowhere to inject it anyway (same trap as `telegram_bot` /
  `http:`). The HACS integration (`ofalvai/home-assistant-candy`) publishes only 3
  sensors, **drops 10 fields** the device reports (incl. `DryT`, so a washer-DRYER
  loses all drying data), and **divides `RemTime` by 60 assuming seconds** — it's
  minutes here, proven by its own `TumbleDryerStatus` reading the same field
  undivided. `charts/home-assistant/packages/lavarropas.yaml` therefore polls the
  same endpoint and republishes everything correctly, and the integration was
  **removed** (config entry deleted 2026-08-17) — it polled the same endpoint every
  60 s and the device answers ONE connection at a time, so it collided with the
  package's fetch (`Empty reply from server`). Don't re-add it. The package's command
  retries 5× for the same reason; the device also ignores ICMP (find it by its UDP
  broadcast heartbeat on :55555, not by ping). See docs/lavarropas-candy.md.
- **lavarropas Candy — writing works, but NOT the way `encrypted=1` implies.**
  `/http-write.json?encrypted=1&data=<hex>` drives the machine (select program,
  set temp/spin/dry, start, cancel), and `encrypted=1` is mandatory (`encrypted=0`
  → `BAD REQUEST`) — but `data=` is the hex of the **plain** command: XOR-encrypting
  it under the read key is accepted and silently ignored, which is what makes the
  write path look dead. Worse, the reply is **always** `{"response":"SUCCESS"}` —
  for an empty request, a valid command, or invented parameters alike — so the only
  proof a command landed is a changed field in `/http-read.json`. Write names are
  NOT read names (`PrNm`/`TmpTgt`/`SpdTgt`/`Dry` in, `Pr`/`Temp`/`SpinSp`/`DryT`
  out; writing `Temp=` does nothing), `PrNm` also overwrites the recipe with the
  program's defaults so overrides must ride in the SAME command, and `PrNm` ≠ `Pr`
  (`PrNm=3` reads back `Pr=2`). Above all: **a burst of writes wedges the Wi-Fi
  module** (it keeps answering reads, with incoherent values) and only a power
  cycle recovers it — so the HA scripts send one command per press and the
  `shell_command` retries 3× at most. Protocol, program table and the measured
  presets in docs/lavarropas-candy.md §8.
- **home-assistant — the robot vacuum is Xiaomi Miot over local miIO.** The
  Xiaomi S40 Pro (`xiaomi.vacuum.ov71gl`) is a host/token config entry
  (`aspiradora.lan` + the device token, `.storage` only), driven by
  `packages/aspiradora.yaml`. Room cleans are MIoT action 2.16 with the room ids
  as ONE plain string (`"4,5"`; a JSON list is accepted and ignored), verified on
  this robot, and rooms are looked up by their Mi Home name
  (unnamed ones all read `""`). Whole-house vs room = `vacuum.sweep_type` 1 vs 3.
  The package's `xiaomi_miot: translations` must leave `vacuum.status` alone: the
  integration matches the English status text to set the vacuum's state. Keep
  its `exclude_state_attributes: [updated_at]`: without it the hidden
  `button.aspiradora_info` (every property, ~9 KB) is a new recorder row every
  ~5 s poll, most of the database. The
  kids' room (stairs without a railing) must stay off the robot's map. See
  docs/home-assistant.md#robot-vacuum.
- **home-assistant — the front-door lock is cloud-only, through Xiaomi Home.**
  The Xiaomi Self-Install Smart Lock (`xiaomi.lock.d100e`) is battery Wi-Fi:
  no ping, no miIO, so host/token is out and the official Xiaomi Home
  integration (cloud MQTT push, account linked once, device filter = only the
  lock so the vacuum isn't imported twice) brings it in as `*.cerradura_*`. The
  vendor's translations are `NA`, and the integration keys event attributes by
  translated name, so the language is English plus a `.storage` override from
  `scripts/xiaomi_home_names.py`; `packages/cerradura.yaml` compares against
  those spec names (`Lock`, `Open`, `Operation`, `Key ID`). Keep the unlock
  actions, user management and the Matter code disabled, and every `switch`
  hidden (Google exposes visible switches; one enables voice unlock). An event
  entity's state is its last event's time: consumers check it's fresh, since a
  restore or a return from `unavailable` shows the old one again. Remote
  lock/unlock can't go through the cloud (it rejects `ble-*`, the rest need a
  `Secret`): it goes through Matter (next bullet). The app and Google show one
  template `lock.cerradura` (*Abierta* while the door is open, else the Matter
  state); `lock.puerta_principal` and the door/bolt sensors behind it are
  hidden in the registry. The door sensor is trigger-based so it holds through
  the cloud's flaps; time a door `for:` on it, never on the raw entity. Only `Lock` is locked;
  `LockTongueProtruding` is the latch with the deadbolt back. See
  docs/home-assistant.md#front-door-lock.
- **home-assistant — the Matter server listens on localhost only.**
  `home-assistant-matter-server` (matterjs-server; python-matter-server is
  archived) is hostNetwork for IPv6 link-local + mDNS, so without
  `LISTEN_ADDRESS=127.0.0.1` its unauthenticated WebSocket, which can unlock the
  front door, would be open to the LAN. HA's entry uses `ws://127.0.0.1:5580/ws`
  (`.storage`), and the probes dial `127.0.0.1` from the kubelet. Its fabric is
  `/config/matter-server` on HA's PVC, inside HA's nightly backup: losing it
  means pairing every Matter device again. See docs/home-assistant.md#matter.
- **home-assistant — the Thread border router is the host's.** The lock's
  Matter is Thread, so `templates/otbr.yaml` runs OpenThread's
  `openthread/border-router` (only `sha-*` tags are fixed) on an ESP32-C6
  flashed with ESP-IDF's `ot_rcp`, mounted by its `/dev/serial/by-id` path
  (the board has a second serial port, the chip's own USB). It is
  privileged + hostNetwork: `wpan0`, its routes and the image's ip6tables/
  ipset rules sit in the host's namespace, and an init container sets
  IPv6 `all.forwarding=1` so a phone on the LAN reaches Thread devices.
  Keep `eth0` `accept_ra` at 0 (the router's RAs would put a public IPv6
  address on the Pi). REST on `127.0.0.1:8081` (it can replace the
  network), web UI on 8082 (8080 is Pi-hole's). The dataset is
  `/config/otbr` on HA's PVC. See docs/home-assistant.md#thread.
- **psy-sampler — public image, click-free by lanes.**
  `imagePullSecrets: []` because the image only holds what anyone downloads from
  psy.agu.com.ar; GHCR creates the package PRIVATE on the first CI push, so it must
  be flipped to public once by hand (GitHub > Packages > Change visibility) or the
  pod sits in ImagePullBackOff. Audio: never cancel queued
  notes one by one; a variant change fades the whole per-layer gain "lane" (30 ms,
  starting on the step where the new lane enters, so it is a grid-aligned
  crossfade) and opens a fresh one that backfills the lookahead window; Parar
  fades immediately. Nothing may be
  scheduled closer than `SAFETY` (15 ms) to `currentTime`: a note whose start is
  already past begins mid-envelope = click. `voices.test.js` enforces "every
  audible source starts and ends at gain 0" for every variant, synth and FX — keep
  it passing when adding a voice. A sound's `shape` (cut + fades, shape.js,
  the editor's Waveform box) wraps every event: drum and note voices return
  nothing, so `ringing()` reads their end from the latest source `stop()`
  they schedule, and a new voice must stop its sources when it falls silent.
  Every variant is DATA (patterns.js `DEFAULTS`:
  drum steps / piano-roll notes + synth / FX params, plus an `insert` (filter +
  distortion, insert.js) and an optional user `sample` that replaces the voice
  but keeps it as the `fallback` whenever the sample isn't decoded) that the UI
  edits and hands to `engine.setData()`; edits persist per browser in
  localStorage and are run through `sanitize()` on load. Kick and bass are
  exclusive lanes, perc/lead/pad/glitch stack. The 🌅 outro is in `SECTIONS`
  but NOT in `SECTION_IDS`: only a closing queues it (no pick, plan, phase
  button or snapshot leads there), so seeds replay; don't list it with the rest. A style with no pool for a layer
  would leave it out WITHOUT drawing from the PRNG (`leftOut`), the way to add
  a layer without shifting old seeds (every style has a glitch pool, so that
  layer did shift them); a `manual` layer (the classics, famous melodies in
  src/audio/classics.js) is invisible to the pilot and the ✨ AI, and `arrange`
  carries one played by hand through every section. A notes part can be
  several loops long (`loops`): it counts from the bar its lane came in on
  (`lane.from`), while 2-bar parts keep counting from ▶ so old seeds replay. The whole mix ends in audio/master.js (subsonic HP, mono
  below 120 Hz, 3-band compressor, limiter, a -1 dBFS ceiling): Web Audio
  compressors add makeup gain, taken back by measured constants, so re-measure
  at the destination before touching them. Anything that must land on the grid (queued clicks, autopilot, improvise
  variations) goes through `engine.onBar()`, never a UI timer; Tap is the one
  thing that moves the grid itself (`engine.restart()` on the first tap of a count,
  `engine.align()` after), timed by the event's `timeStamp` and mapped through
  `getOutputTimestamp()` — `Date.now()` in the handler jitters by main-thread load.
  Starting volumes are set BY EAR, not by peak or RMS: `audio/loudness.js`
  (`SYNTH_DB` matches the synths of a group, `DB` each factory sound against the
  kick; ISO 226 + Stevens Mark VI, N5) scales the lane under the layer level and
  over `level`, which the autopilot rides, so never fold it into `level`. A new
  sound or synth needs a measured row, and a driven sound plays quieter on
  purpose (`insert.js` `DRIVE_TRIM`); the ✨ AI's drive amounts are its own
  (`dress.js` `AI_DRIVE`, `DRIVES`). See docs/psy-sampler.md#loudness.
  Every part is written in A: the mix's tonic (`ws.key`, 🔗 `&key=`) moves
  note events at the engine (`keyed`), never the stored notes, so seeds and
  the ✨ AI's degrees are key-free; never snap notes to the scale.
  Sounds banned with ⊘ (`ws.banned`) leave the pilot's and the ✨ AI's lists
  via `unbanned()`, so they shorten pools and travel in 🔗's `&s=`; banned FX
  are drawn and then dropped, so they don't shift seeds.
  Duplicated sounds are ids `<base>~n` resolved through the base
  (`defOf`/`baseOf`), not new DEFAULTS entries. A seed must replay the same track anywhere: the autopilot
  reads pools sorted by id and consumes its PRNG even when it skips a user-owned
  part — keep both when touching it. Hit/note mods (Strudel-style chance,
  `a:b` condition, ratchet) follow the same rule: `passes()` draws from a hash
  of id, loop and step, never `Math.random`. A seed also dresses each sound (params,
  synth) from `seed/id` (dress.js), NOT from that PRNG, so a sound stays the
  same while it comes and goes; so do drops (and their shape, 1-8 bars, dress.js
  `DROPS`), phrase fills, bass cuts, tone (hp/lp) rides,
  the peak pump and the pilot's 🔀 (rules or dress.js `coin(seed, key)`), and
  the build's tease odds reuse pick()'s single draw; every autopilot section must play a lead or a
  pad (a bare kick/bass/perc mix lives one bar at most). Bar overlays (the
  build-up roll, a drop's silenced kick/bass bars, bass cuts, fills) live in
  `feed()` one bar at a time and never reach storage. The tone hp/lp pair is always in the insert
  chain (an identity when open) so an autopilot ride never swaps chains. All UI text lives in `src/i18n/{es,en,pt}.js`
  (same shape, enforced by a test). One browser runs ONE sampler (`src/tabs.js`): the tab in use holds a
  Web Lock and the app mounts only once a new tab steals it (the notice
  asks first); the robbed tab stops, flushes and reloads. Don't mount the app
  before `claimTab()` resolves. Likewise one DEVICE per account: psy-sync
  keeps an in-memory lease (`PUT /api/device` beats, 70 s timeout, never
  SQLite) and refuses saves from a device that lost it; `cloud.js` only
  uploads while holding it. Cloud save is deliberately NOT behind
  google-auth: that allowlist opens the dashboards, so psy-sync verifies Google
  ID tokens itself and issues its own cookie — never route /api/ through
  oauth2-proxy. The server stores the workspace opaquely; the page's
  `normalize()` is still the only gate. Samples are sniffed server-side (magic
  bytes, never the client's type) and the shared `sync.samples.total` cap, not
  the PVC size (local-path ignores it), is what protects the SD card. Its PVC
  (SQLite + samples + session key) has no backup. nginx sends a CSP (configmap.yaml):
  a new third-party origin is blocked until listed there. Share links are untrusted
  input: `#s=` and `#snap=` (one snapshot) inflate to `SOUNDS_MAX` at most, and
  outside names are looked up with `Object.hasOwn`, never `in`. Sample import:
  Chromium and Firefox can't decode AIFF/CAF/AU, so `src/import/pcm.js` does, and
  whatever not EVERY browser decodes is re-encoded to WAV in the page before upload
  (a sample must play wherever its owner signs in) — don't widen psy-sync's
  `sniffAudio` for it. Project files (Ableton `.als`…) only hold paths the page
  can't follow: their samples must come in the same selection (the project folder).
  ● Stems (zip of one WAV per layer + the effect returns, for a DAW) relies on
  there being NO single master gain: every lane and shot goes into its layer's
  stem gain (0.7) and the stems sum into the DJ filter, so a new layer needs its
  `LAYER_LEVEL` entry (that is what makes its stem, `STEMS`). The stems are tapped
  by ONE multi-input `psy-tap` worklet (never one per stem: separate nodes don't
  start on the same frame) and the take starts on a queued bar's frame
  (`currentFrame` rides each block). See docs/psy-sampler.md.
  🎙 recording (`src/audio/mic.js`) taps the mic through `engine.tap(onAudio, source)`
  into a mono `createTake` with a `threshold` and a `preroll`: a mic is never
  digitally silent, so the default `SILENCE` (-80 dBFS) would start every take on the
  room's hiss. Echo cancelling, noise suppression and auto gain stay off.
  A take's effects (presets + sliders) are baked into the file before upload, in a
  worker; stereo output goes up 16-bit to stay under 3 MiB. 🎧 plays the mic through
  the SAME streaming chain (`src/audio/fxChain.js`, state kept between blocks) in the
  `psy-take-fx` worklet: keep a stage streaming, and keep fxChain.js free of browser
  APIs (a worklet's scope lacks them). It's imported `?worker&url` so its imports are bundled.
  🎛 FLX4 (`src/flx4.js`, Web MIDI): absolute controls pick up, and a layer control off its
  neutral holds that layer's levels from the autopilot (`mixIn` skips it, no PRNG involved).
  A MIDI message is no user gesture: the 🎛 click is what lets its PLAY start the audio.
  The ✨ AI
  first plans the opening from silence, armed (`openingPrompt`: a long,
  spacey intro, 16-32 bars, with more room than `SECTIONS.intro` via
  `OPENING`, laid over the seed's draw by `openWith`, dropped if it lands
  after ▶; 🔗 carries it as `&open=`; `pilot.opening` rides `OPENING_MIX` /
  `OPENING_TONE`, fading a filtered kick then bass in, and drops into the next
  section with kick and bass snapped open),
  then picks the form of each track (`planForm`: one of `FORMS`, by the set's
  length, with each section's bars, walked as `pilot.form` `{ section, loops }`
  after the hand queue; the next one is asked as it runs out, Aplicar keeps
  it; on the timeline a click makes a section the next one (`jumpTo`, like ⏭)
  and − / + or dragging its edge change its bars: a plan just stretches, an
  unplanned one is asked for at that length), then plans sections ahead, one ask each, until `AHEAD` (3) are planned (`run.ahead`;
  which, bars, per-layer ids, plus `dress` macros and
  melodic `parts` in scale degrees for the sounds it names — applied when that
  section starts, from factory/seed values so a replay lands the same, never on
  the held theme or an owned sound); a queue change keeps only the plans its
  sections still lead to (`keptAhead`), an applied vibe (Aplicar/Enter) drops
  them all but the next section's, a buffer so none plays unplanned while the
  model thinks; with nothing left to plan, its idle time goes to touches
  (`planTouch`: a filter or distortion on the lead or classic playing, for
  1-4 loops, landing on the next loop's first beat). A touch is a `feed()`
  overlay, never stored and never in a link, and any plan ask aborts it
  (`ask()`), so it can't hold a plan up; from silence ✨ arms the autopilot and plans `AHEAD` before ▶
  (🤖 plays by itself once they are in); the pilot takes the next section's plan
  only before the playing section's last loop (`withPlan`, else it is dropped),
  and with no plan `advance()`/`arrange()` must draw exactly as before (old
  seeds). A model's answer is untrusted like a link: `normalizePlan()` is its
  gate. Plans can't come back from a seed, so 🔗 carries them (`&ai=`) and a
  link replays them section by section from silence, model or not. LM Studio and
  the linked accounts' APIs are fetched by the page: their origins must be in
  the CSP (`ai.connectSrc`). An API key stays in `psy-sampler:ai`, never in the
  workspace, a link or psy-sync. See docs/psy-sampler.md.
- **home-site Fractal Lab — the visuals window hears Trance Lab only through
  `window.opener`.** The sites are different origins, so `launch.js` opens it
  WITHOUT `noopener`, and neither nginx may send `Cross-Origin-Opener-Policy:
  same-origin` (opener → null, the show never hears the sampler). The window
  takes messages only from `source === opener` with an origin `isSampler()`
  accepts (psy + `pr-<n>-psy` previews; a new sampler host goes there), and the
  feed posts only to `VISUALS_URL`'s origin. In a shader, never add a beat
  envelope (`uKick`, `uBass`...) to a position, zoom or warp: it snaps out and
  slides back (a broken boomerang). Motion rides `uPush` (only forward, braking
  by friction, `visuals/motion.js`), swells ride `uSurge`, envelopes are for
  light. Each WebGL view gets a NEW canvas per mount (`mountCanvas` in `gl.js`):
  StrictMode's second effect run on a canvas whose context `destroy()` lost
  gets no context back, and `gl.js` ignores the late `webglcontextlost` of a
  context it destroyed itself. `bulbDE`/`march()` (space/mandelbulb.js) and
  `reefAt()` (visuals/flight.js) are JS copies of shader distance estimates:
  keep each in step with its GLSL. See docs/fractal-lab.md.
- **psy-sampler-previews — forks must never deploy, and the generator can't
  tell.** The GitHub PR generator filters on labels/branch/title only, with no
  fork flag. So the gate is the `psy-preview` label, added only by
  `psy-sampler-preview.yml` for a branch of this repo, after its image is
  pushed. The Application tracks `{{ .branch }}`, NOT `{{ .head_sha }}`: Argo CD
  resolves a branch name in this repo, while a sha would also reach fork
  commits through GitHub's `refs/pull/*`. Don't "fix" it to the sha. The
  AppProject (no cluster-scoped kinds, a kind whitelist, one namespace) and the
  namespace's Pod Security `baseline` are the backstop. A new kind in
  charts/psy-sampler breaks previews until it's whitelisted there. Previews
  share one namespace, so anything the chart names must derive from the
  fullname (the google-auth Middlewares do). Cloud save stays off there: Google
  OAuth JS origins take no wildcard. DNS is the `*.agu.com.ar` DDNS record; TLS
  is one shared `*.agu.com.ar` origin cert (`ingress.tlsDomains`).
- **wg-easy — iptables-nft, pod network, users by script.** The image points
  `iptables` at the legacy backend; the Pi's kernel doesn't load `ip_tables`/
  `iptable_nat` (k3s is nf_tables), so `wg-quick up` dies on its first rule. The
  container command repoints `/etc/alternatives/ip{,6}tables*` at
  `xtables-nft-multi` before `exec`ing the image's CMD; keep that if you touch
  the command. It runs on the pod network (rules stay in its netns), with the
  forwarding sysctls set by a privileged init container (not "safe" sysctls).
  51820/udp is the pod's `hostPort`, NOT a LoadBalancer Service: klipper's
  svclb masquerades, so every peer endpoint (UI + metrics) read `10.42.0.1`.
  `INIT_*` apply on the FIRST start only; after that host/DNS/AllowedIPs are DB
  state, edited in the UI. wg-easy has no UI to create users and
  `OAUTH_AUTO_REGISTER=true` would let ANY Google account create a device and
  leave through the home IP, so users go in with `scripts/vpn-user.sh` (email
  matched exactly, lowercase) as `client`s; admins are `OAUTH_ADMIN_EMAILS`
  (sealed `wg-easy-admins`), re-applied by the fork at every Google sign-in.
  The fork's image CMD wraps the server in `iptables-backend`, which would pick
  legacy if `iptables-legacy -L` works (autoloading the host's ip_tables), so
  the container command selects nft with `update-alternatives` and starts
  `node server/index.mjs` without it. It also carries upstream-master
  migrations: rolling back to an older image means restoring the DB backup. The endpoint
  `wg.agu.com.ar` must be grey: favonia applies `dnsOnly` only when it CREATES a
  record. A tunnel up at home is allowed: it hides the phone from Pi-hole, so
  HA presence also reads wg-easy's metrics (handshake from the LAN or the home
  public IP; see the presence bullet). See docs/vpn.md.
- **backups — group by host, not paths.** HA's backup tar is named after its day,
  so restic's default `forget` grouping (host + paths) would keep every snapshot
  forever; `charts/backups` forgets with `--group-by host`. Targets share one
  repo: space their schedules (prune locks it; `--retry-lock` covers overlap).
- **New public hostnames** must be added to `charts/cloudflare-ddns/values.yaml`
  `domains:` (the DDNS updater creates the Cloudflare A records).
- Local env: `helm` v3.14.2; chart-dependency repos (vm, oauth2-proxy,
  prometheus-community) are reachable for `helm dependency build`.

## Validating changes

Charts (no CI renders these — run helm locally before committing):

```bash
helm lint charts/<name>
helm template t charts/<name>            # render with defaults
helm template t charts/<name> --set k=v  # exercise conditional paths
```

ESPHome configs (no CI either — the `esphome` CLI is installed locally):

```bash
esphome config esphome/<device>.yaml     # validates against the pinned components
```

Site (`images/home-site/`) — CI runs these on PRs/pushes, but run them locally too:

```bash
cd images/home-site
npm test            # Vitest unit + component tests (vitest run)
npm run build       # production bundle (also catches import/JSX errors)
```

Sampler (`images/psy-sampler/`) — same commands, plus lint; CI runs them in
`psy-sampler-test.yml`:

```bash
cd images/psy-sampler
npm run lint && npm test && npm run build
```

When adding logic to a site app, keep the pure/computational part in a plain
`.js` module beside the component (e.g. `mandelbrot.js`) and add a `*.test.js`
next to it — components stay thin and the math gets covered.

## Commit & release conventions

**Always use [Conventional Commits](https://www.conventionalcommits.org/).** This
isn't cosmetic — it drives the automated tag/release pipeline, and it's enforced.

- **Squash-merge only** (merge & rebase are disabled on the repo). The repo is set
  to use the **PR title as the squash commit subject**, so the PR title is what
  lands on `main` and what the release tooling reads. `.github/workflows/pr-lint.yml`
  (amannn/action-semantic-pull-request) **fails any PR whose title isn't a
  Conventional Commit** — so write `feat: …`, `fix: …`, `docs: …`, not `add thing`.
- **`release.yml`** (push to `main`, mathieudutour/github-tag-action +
  softprops/action-gh-release) computes the next tag from the commits since the
  last tag and publishes a GitHub release with the conventional-commit changelog:

  | Commit type | Bump |
  |---|---|
  | `feat:` | minor |
  | `fix:` | patch |
  | `feat!:` / `BREAKING CHANGE:` footer | major |
  | `build:` / `chore:` / `docs:` / Image Updater `build:` write-backs | **none** (no release) |

  `default_bump: false` is why non-bumping types (and the Image Updater's automated
  commits) cut no release — flip it to `patch` only if you want a tag on every push.
- **Tags/releases are bookkeeping only** — nothing deploys off them. ArgoCD syncs
  `main` directly; the SPA still updates by digest. Don't gate deploys on a tag.
- Versioning started from a seeded **`v0.0.0`** genesis tag (gives the action a
  real baseline; the implicit no-tag baseline would create nothing under
  `default_bump: false`); the first release is **`v1.0.0`**.

## Repo security settings (GitHub side, not in git)

They apply to the repo, so a workflow that is fine in git can still be refused:

- **Actions policy `owner only`** (Settings > Actions > Policies): only `frodoagu`
  starts workflows, and only through `push`, `pull_request` or
  `workflow_dispatch`. A new event (`schedule`...) or a bot must be added there
  first. Outsiders' PRs get no CI at all.
- **Allowed actions**: GitHub's own plus a list of third-party ones, all pinned to a
  full commit SHA. A new third-party action goes on that list first
  (`gh api repos/frodoagu/home/actions/permissions/selected-actions`).
- **Rulesets**: `main` can't be deleted or force-pushed, `v*` tags can't be moved
  or deleted. Secret scanning blocks pushes that carry a known token format.
- **No Actions secrets.** Any workflow on any branch of the repo can read
  repository secrets, so a credential CI needs goes in an environment limited to
  `main`. Never use `pull_request_target`.
- None of this stops a stolen token of the owner's: it can push to `main`, which
  Argo CD deploys, and an admin one can undo the settings.

## Deploying

ArgoCD picks up commits automatically (`syncPolicy.automated`, prune + selfHeal).
Manual nudge if needed: `argocd app sync <name>` or `kubectl -n argocd ...`.
