<div align="center">

<img src="docs/logo.png" alt="Sierras Pi Lab" width="180" />

# home 🏠

**Agu's home-lab GitOps repository** — Helm charts and ArgoCD applications for
services running on a Raspberry Pi with k3s.

</div>

## Stack

| Component | Role | Chart location |
|---|---|---|
| [Traefik](https://traefik.io/) | Ingress / load-balancer with automatic Let's Encrypt TLS (k3s-bundled, configured via this repo) | `charts/traefik-config/` |
| [Argo CD](https://argo-cd.readthedocs.io/) | GitOps continuous delivery (Google login via bundled Dex/OIDC) | `charts/argocd/` |
| [oauth2-proxy](https://oauth2-proxy.github.io/oauth2-proxy/) | Google sign-in gate for the Traefik dashboard (Traefik ForwardAuth) | `charts/oauth2-proxy/` |
| [Home Assistant](https://www.home-assistant.io/) | Home automation | `charts/home-assistant/` |
| [nginx](https://nginx.org/) | Serves the `agu.com.ar` SPA (built from `images/home-site/` into a GHCR image) | `charts/agu-spa/` |
| [nginx](https://nginx.org/) | Serves `psy.agu.com.ar`, Trance Lab (formerly Psy Layers DAW), a free online DAW for psytrance and techno in the browser (Web Audio, built from `images/psy-sampler/` into a GHCR image) | `charts/psy-sampler/` |
| [Argo CD ApplicationSet](https://argo-cd.readthedocs.io/en/stable/operator-manual/applicationset/) | PR previews of psy-sampler at `pr-<n>-psy.agu.com.ar` (pull-request generator, Google sign-in gated) | `charts/psy-sampler-previews/` |
| [nginx](https://nginx.org/) | Serves the `yaskia.com` SPA — chart + source live in the separate [`frodoagu/yaskia`](https://github.com/frodoagu/yaskia) repo; only the ArgoCD `Application` lives here | `apps/yaskia-spa.yaml` |
| [Argo CD Image Updater](https://argocd-image-updater.readthedocs.io/) | Auto-updates the CI-built images (SPA, sampler, firewall) — pins new digests into git | `charts/argocd-image-updater/` |
| [cloudflare-ddns](https://github.com/favonia/cloudflare-ddns) | Dynamic DNS – keeps Cloudflare records on the home public IP | `charts/cloudflare-ddns/` |
| [VictoriaMetrics + Grafana](https://docs.victoriametrics.com/) | Lightweight monitoring — metrics, dashboards, RPi temp/throttling, Pi-hole stats, blackbox uptime, Telegram alerts | `charts/monitoring/` |
| [Pi-hole](https://pi-hole.net/) | Network-wide DNS ad-blocker + LAN DHCP server (hostNetwork) | `charts/pihole/` |
| [VictoriaLogs](https://docs.victoriametrics.com/victorialogs/) | Cluster-wide log aggregation (single node) + bundled Vector collector; queryable from Grafana | `charts/victoria-logs/` |
| [Sealed Secrets](https://github.com/bitnami-labs/sealed-secrets) | Commit **encrypted** secrets to git; the in-cluster controller decrypts them | `charts/sealed-secrets/` |
| [homepage](https://gethomepage.dev/) | Dashboard / start page for the lab (Google sign-in gated) | `charts/homepage/` |
| [wg-easy](https://github.com/wg-easy/wg-easy) ([our fork](https://github.com/frodoagu/wg-easy)) | WireGuard VPN out through the home IP (Android / Windows / Linux clients) + admin UI at `vpn.agu.com.ar` behind its own Google sign-in, devices owned per user | `charts/wg-easy/` |
| [restic](https://restic.net/) | Nightly off-Pi backups of the wg-easy database and Home Assistant's own backup to Cloudflare R2 | `charts/backups/` |
| [nftables](https://nftables.org/) | Cloudflare-only origin firewall — DaemonSet dropping direct-to-public-IP hits on tcp/80,443 (and non-LAN udp/443 QUIC) | `charts/origin-firewall/` |

## Architecture

```mermaid
flowchart TD
    Internet([Internet])
    CF[Cloudflare DNS<br/>agu.com.ar zone]
    Router[Home Router<br/>forwards TCP 80/443 + UDP 51820]

    Internet -->|DNS lookup| CF
    Internet -->|HTTPS| Router

    Repo[(Git repo<br/>frodoagu/home)]
    GHA[GitHub Actions<br/>build-site]
    GHCR[(GHCR<br/>home-site image)]

    subgraph RPi["Raspberry Pi · k3s"]
        Traefik[Traefik<br/>bundled · LoadBalancer 80/443<br/>Let's Encrypt DNS-01]
        Argo[Argo CD<br/>Google login · Dex/OIDC]
        IU[Argo CD<br/>Image Updater]
        OA2[oauth2-proxy<br/>Google ForwardAuth]
        SS[sealed-secrets<br/>controller · decrypts git secrets]
        HA[Home Assistant<br/>hostNetwork · Bluetooth]
        SPA[agu-spa<br/>React SPA]
        PSY[psy-sampler<br/>Web Audio SPA]
        YASKIA[yaskia-spa<br/>React SPA · ext. repo]
        DDNS[cloudflare-ddns]
        PIHOLE[Pi-hole<br/>hostNetwork · DNS/DHCP]
        MON[monitoring<br/>VictoriaMetrics · Grafana<br/>node/RPi · blackbox]
        VL[VictoriaLogs<br/>logs + Vector collector]
        HP[homepage<br/>start page]
        WG[wg-easy<br/>WireGuard VPN · admin UI]
        BK[backups<br/>restic CronJobs]
    end

    R2[(Cloudflare R2<br/>agu-backups)]

    Router --> Traefik
    Traefik -->|argocd.agu.com.ar| Argo
    Traefik -->|home.agu.com.ar| HA
    Traefik -->|agu.com.ar| SPA
    Traefik -->|www.agu.com.ar 301| SPA
    Traefik -->|psy.agu.com.ar| PSY
    Traefik -->|yaskia.com| YASKIA
    Traefik -->|traefik.agu.com.ar<br/>dashboard| Traefik
    Traefik -->|auth.agu.com.ar| OA2
    Traefik -->|grafana.agu.com.ar| MON
    Traefik -->|logs.agu.com.ar| VL
    Traefik -->|alertmanager.agu.com.ar| MON
    Traefik -->|dash.agu.com.ar| HP
    Traefik -->|pihole.agu.com.ar| PIHOLE
    Traefik -->|vpn.agu.com.ar| WG
    Router -->|wg.agu.com.ar<br/>UDP 51820| WG
    BK -->|nightly| R2
    Traefik -.->|ForwardAuth on dashboard +<br/>grafana · alertmanager · logs · dash · pihole| OA2

    Argo -.->|App of Apps sync| Traefik
    Argo -.-> HA
    Argo -.-> SPA
    Argo -.-> PSY
    Argo -.-> YASKIA
    Argo -.-> DDNS
    Argo -.-> IU
    Argo -.-> OA2
    Argo -.-> SS
    Argo -.-> PIHOLE
    Argo -.-> MON
    Argo -.-> VL
    Argo -.-> HP

    SS -.->|unseal SealedSecrets| Argo
    MON -.->|alerts| TG([Telegram])
    VL -.->|datasource| MON

    Traefik -->|ACME DNS-01| CF
    DDNS -->|update A records| CF
    HA -->|mDNS/SSDP discovery| LAN([LAN devices])

    %% SPA build & auto-update pipeline
    Repo -->|push images/home-site/| GHA
    GHA -->|push :latest arm64| GHCR
    GHCR -.->|watch digest| IU
    IU -->|pin digest write-back| Repo
    GHCR -.->|pull image| SPA
    Repo -->|webhook → sync| Argo
```

ArgoCD manages all deployments using the [App of Apps](https://argo-cd.readthedocs.io/en/stable/operator-manual/cluster-bootstrapping/) pattern – every chart in this repo is declared as an `Application` under `apps/`.

## LAN devices

Pi-hole is the LAN's DHCP server and gives a fixed address to every device that
something addresses by IP, plus the household's computers and phones. Each one
also resolves as `<name>.lan`. The source of truth is
`dhcp.reservations` in [charts/pihole/values.yaml](charts/pihole/values.yaml),
so update this table whenever you change that list. The address plan and the
renumbering caveats are in [docs/pihole.md](docs/pihole.md#static-dhcp-reservations).

| IP | Name (`.lan`) | Device | Where |
|---|---|---|---|
| `192.168.0.1` | — | Router (gateway) | |
| `192.168.0.10` | `esphome-btproxy` | ESPHome BLE proxy (prebuilt) | bedroom |
| `192.168.0.11` | `ble-proxy` | ESPHome BLE proxy ([esphome/ble-proxy.yaml](esphome/ble-proxy.yaml)) | kitchen |
| `192.168.0.20` | `shelly-escalera` | Shelly 1 Mini Gen4, outdoor light | stairs door |
| `192.168.0.21` | `shelly-puerta-principal` | Shelly 1 Mini Gen4, outdoor light | front door |
| `192.168.0.30` | `broadlink-1` | Broadlink IR blaster | bedroom |
| `192.168.0.31` | `broadlink-2` | Broadlink IR blaster | living |
| `192.168.0.32` | `broadlink-3` | Broadlink IR blaster | kitchen |
| `192.168.0.33` | `broadlink-4` | Broadlink IR blaster | kids' room |
| `192.168.0.40` | `lavarropas` | Candy simply-Fi washer-dryer | |
| `192.168.0.41` | `aspiradora` | Xiaomi Robot Vacuum S40 Pro | |
| `192.168.0.50` | `tv-sala` | LG webOS TV | living |
| `192.168.0.51` | `tv-dormitorio` | LG webOS TV | bedroom |
| `192.168.0.60` | `velador-dormitorio` | WiZ Squire lamp (table lamp) | bedroom |
| `192.168.0.61` | `velador-oficina` | WiZ RGBW Tunable lamp (table lamp) | office |
| `192.168.0.62` | `lampara-bano` | WiZ RGBW Tunable lamp | bathroom |
| `192.168.0.63` | `lampara-salon` | WiZ RGBW Tunable lamp | living |
| `192.168.0.64` | `lampara-oficina` | WiZ RGBW Tunable lamp, on a plain wall switch | office |
| `192.168.0.65` | `lampara-dormitorio` | WiZ RGBW Tunable lamp, on a plain wall switch | bedroom |
| `192.168.0.66` | `lampara-escalera` | WiZ RGBW Tunable lamp, on a plain wall switch | stairs to the kids' room |
| `192.168.0.70` | `pc-fede` | Fede's gaming PC | |
| `192.168.0.71` | `think` | Fede's work laptop | |
| `192.168.0.72` | `pc-noah` | Noah's PC (Wi-Fi) | |
| `192.168.0.73` | `pc-julian` | Julian's PC (Wi-Fi) | |
| `192.168.0.80` | `celu-fede` | Fede's phone, motorola edge 70 | |
| `192.168.0.90` | `cerradura` | Xiaomi Self-Install Smart Lock | front door |
| `192.168.0.100` | — | Raspberry Pi (k3s, Home Assistant, Pi-hole). Static on the host | |
| `.150 – .250` | — | Dynamic DHCP pool | |

## Prerequisites

- Raspberry Pi (tested on RPi 4) running [k3s](https://k3s.io/)
- `kubectl` and `helm` CLI configured to reach the cluster
- The `agu.com.ar` zone hosted on [Cloudflare](https://www.cloudflare.com/) and
  a Cloudflare API token with **Zone:DNS:Edit**. The `cloudflare-ddns` app
  creates/updates these A records to track the home public IP:
  - `agu.com.ar` → agu-spa (apex static site)
  - `www.agu.com.ar` → 301 redirect to `agu.com.ar`
  - `psy.agu.com.ar` → psy-sampler (public static site)
  - `*.agu.com.ar` → catch-all for the psy-sampler PR previews
    (`pr-<n>-psy.agu.com.ar`, google-auth gated); the explicit records win over it
  - `home.agu.com.ar` → Home Assistant
  - `argocd.agu.com.ar` → Argo CD
  - `traefik.agu.com.ar` → Traefik dashboard
  - `auth.agu.com.ar` → oauth2-proxy (Google sign-in for the dashboard)
  - `grafana.agu.com.ar` → Grafana (monitoring, gated by the same Google sign-in)
  - `alertmanager.agu.com.ar` → Alertmanager UI: active alerts, silences (google-auth gated)
  - `logs.agu.com.ar` → VictoriaLogs UI (google-auth gated)
  - `dash.agu.com.ar` → homepage start page (google-auth gated)
  - `pihole.agu.com.ar` → Pi-hole admin UI (google-auth gated)
  - `vpn.agu.com.ar` → wg-easy admin UI (its own Google sign-in)
  - `wg.agu.com.ar` → WireGuard endpoint, **DNS-only** (grey cloud): Cloudflare can't proxy UDP
- A **second zone**, `yaskia.com`, if you run the `yaskia-spa` app. The same
  `cloudflare-ddns` updater also tracks `yaskia.com` / `www.yaskia.com`, so the
  DDNS token must have **Zone:DNS:Edit on both zones** (one token scoped to both,
  or drop the `yaskia.com` entries from `charts/cloudflare-ddns/values.yaml`).
- Router port-forwarding: **TCP 80** and **TCP 443** → RPi local IP
  - TCP only. Traefik also listens on **udp/443** (HTTP/3) for LAN clients, but
    Cloudflare reaches the origin over TCP, so forwarding UDP 443 would only open
    an unproxied path — the origin firewall drops non-LAN QUIC anyway
    ([docs/tls.md](docs/tls.md#http3-udp443--lan-only)).
  - Recommended hardening: since every service is Cloudflare-proxied, lock the
    origin to Cloudflare's IP ranges so nobody can reach it by raw IP — deployed
    as the `origin-firewall` app (nftables DaemonSet), see
    [docs/origin-firewall.md](docs/origin-firewall.md).
- Router port-forwarding: **UDP 51820** → RPi local IP, for the WireGuard VPN
  ([docs/vpn.md](docs/vpn.md)).

## Setup from a fresh Raspberry Pi OS

These steps take a brand-new RPi to a running k3s cluster ready for the Quick
start below. Run them on the Pi (or over SSH).

### 1 – Flash and boot Raspberry Pi OS

Flash **Raspberry Pi OS Lite (64-bit)** with [Raspberry Pi Imager](https://www.raspberrypi.com/software/).
In the imager's advanced options (⚙️) set the hostname, enable SSH, and
configure the user/Wi-Fi so you can log in headless. Then boot the Pi and SSH in:

```bash
ssh <user>@<pi-ip>
```

### 2 – Base system prep

```bash
# Update the OS
sudo apt update && sudo apt full-upgrade -y

# Kernel cmdline: cgroup memory (required by k3s) and PSI, off by default in
# Raspberry Pi OS (pressure metrics, docs/monitoring.md#io-pressure-psi).
# Safe to re-run: each flag is appended only once.
for opt in cgroup_memory=1 cgroup_enable=memory psi=1; do
  grep -qw "$opt" /boot/firmware/cmdline.txt ||
    sudo sed -i "1 s/\$/ $opt/" /boot/firmware/cmdline.txt
done

# Power cuts: the Pi 5 boots as soon as power returns while the bootloader
# keeps WAIT_FOR_POWER_BUTTON=0 (the default); fsck.repair=yes in the stock
# cmdline repairs the root filesystem unattended, and raspberrypi-sys-mods arms
# the hardware watchdog (RuntimeWatchdogSec=1m), so a hang reboots too.
sudo rpi-eeprom-config | grep -E 'WAIT_FOR_POWER_BUTTON|POWER_OFF_ON_HALT|BOOT_ORDER'

# Load WireGuard at boot for the VPN (charts/wg-easy, docs/vpn.md)
echo wireguard | sudo tee /etc/modules-load.d/wireguard.conf

# The Pi needs a static IP (Pi-hole is the LAN's DHCP server) that survives
# the router being off: the static-eth0 profile and the ignore-carrier drop-in
# in docs/pihole.md.
sudo reboot
```

### 3 – Install k3s

This repo uses the **Traefik bundled with k3s** (configured later via a
`HelmChartConfig`), so install k3s with its defaults — no `--disable` needed.
The bundled ServiceLB (klipper) gives Traefik's `LoadBalancer` service the
Pi's IP.

The kubelet must pull images **one at a time**. k3s pulls them in parallel by
default, and a commit that bumps several charts then unpacks every new image
onto the SD card at once: the card sits at 100 % busy, the API server (its
datastore lives on the same card) stalls, probes time out across untouched
pods and controllers lose their leader lease. Serial pulls cap that burst.

```bash
sudo mkdir -p /etc/rancher/k3s
sudo tee /etc/rancher/k3s/config.yaml <<'EOF'
kubelet-arg:
  - "serialize-image-pulls=true"
EOF

curl -sfL https://get.k3s.io | sh -s - --write-kubeconfig-mode 644

# Verify the node is Ready and Traefik is running
sudo k3s kubectl get nodes
sudo k3s kubectl -n kube-system get deploy traefik
```

Upgrading an existing install (one minor at a time, with a datastore backup and
a check of the Traefik chart k3s bundles) is in [docs/k3s.md](docs/k3s.md).

### 4 – Install kubectl & Helm and grab the kubeconfig

```bash
# Helm
curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash

# kubectl — k3s ships it as `k3s kubectl`, but the rest of this guide (and helm)
# calls plain `kubectl`, so put a standalone binary on PATH. RPi 4 is arm64:
curl -fsSLO "https://dl.k8s.io/release/$(curl -fsSL https://dl.k8s.io/release/stable.txt)/bin/linux/arm64/kubectl"
sudo install -m 0755 kubectl /usr/local/bin/kubectl && rm kubectl

# Point kubectl/helm at the k3s cluster
mkdir -p ~/.kube
sudo cp /etc/rancher/k3s/k3s.yaml ~/.kube/config
sudo chown "$(id -u):$(id -g)" ~/.kube/config
export KUBECONFIG=~/.kube/config   # add to ~/.bashrc to persist across sessions
```

### 5 – Clone this repo

```bash
git clone https://github.com/frodoagu/home.git
cd home
```

You're now ready for the Quick start below.

## Quick start

### 1 – Install ArgoCD

```bash
helm repo add argo https://argoproj.github.io/argo-helm
helm repo update
helm upgrade --install argocd charts/argocd \
  --namespace argocd --create-namespace \
  --dependency-update
```

### 2 – Give ArgoCD access to the Git repo

Every `apps/*.yaml` (and `apps/root.yaml`) uses the **SSH** remote
`git@github.com:frodoagu/home.git`, so ArgoCD needs an SSH key to read it — even
for a public repo, SSH always authenticates. Add a **read-only deploy key** for
your fork to ArgoCD (skip this only if you switch every `repoURL` to an
anonymous `https://…` URL of a public repo):

```bash
ssh-keygen -t ed25519 -f argocd-repo -N '' -C 'argocd@home'
# Add the PUBLIC key (argocd-repo.pub) as a Deploy key on the GitHub repo
# (Settings → Deploy keys). Read-only is enough for sync; Image Updater
# write-back uses git-creds (a PAT) separately.
kubectl -n argocd create secret generic repo-home \
  --from-literal=type=git \
  --from-literal=url=git@github.com:frodoagu/home.git \
  --from-file=sshPrivateKey=argocd-repo
kubectl -n argocd label secret repo-home argocd.argoproj.io/secret-type=repository
rm argocd-repo argocd-repo.pub   # private key now lives only in-cluster
```

### 3 – Bootstrap the stack (App of Apps)

Edit the `repoURL` in `apps/root.yaml` (and the other app manifests) to match your fork, then:

```bash
kubectl apply -f apps/root.yaml
```

ArgoCD applies the Traefik `HelmChartConfig` (k3s redeploys Traefik with
Let's Encrypt + the dashboard) and deploys the rest: `sealed-secrets`,
`oauth2-proxy`, Home Assistant, `agu-spa`, `psy-sampler` (+ `psy-sampler-previews`), `yaskia-spa`, `argocd-image-updater`,
`cloudflare-ddns`, `monitoring`, `victoria-logs`, `homepage`, and `pihole`.
Workloads whose secrets aren't decrypted yet stay `Synced`/crash-loop until the
next step provides the Sealed Secrets key.

### 4 – Provision secrets

**You almost never run `kubectl create secret` here.** Every credential the stack
needs is committed **encrypted** as a `SealedSecret`
(`charts/<chart>/templates/<name>-sealed.yaml`); the `sealed-secrets` controller
deployed in the previous step decrypts each into a real Secret automatically. So
bootstrapping secrets means **giving the controller the right private key**, not
creating ten secrets by hand.

**If you have a controller-key backup** (existing cluster, re-flash, or you saved
the key — see the warning below), restore it and let every SealedSecret decrypt:

```bash
kubectl apply -f sealed-secrets-key.backup.yaml          # the off-repo backup
kubectl -n kube-system rollout restart deploy/sealed-secrets-controller
```

That's it — the committed SealedSecrets unseal into real Secrets and the
crash-looping workloads self-heal.

**If this is a brand-new fork** (no backup, and the committed blobs were sealed
with someone else's key), you instead **mint each secret once and re-seal it into
your repo**. [docs/secrets.md](docs/secrets.md) has the full list (Cloudflare
tokens, the Google OAuth client for oauth2-proxy + ArgoCD Dex, GHCR/`git-creds`
for the SPA pipeline, Telegram, optional Home Assistant HomeGraph) with the exact
`kubectl create secret … | kubeseal` command for each. Two external setup steps
aren't k8s secrets and are still required either way:

- **Google OAuth client** — add the redirect URIs
  `https://auth.agu.com.ar/oauth2/callback` and
  `https://argocd.agu.com.ar/api/dex/callback` in the Cloud Console (one client
  backs both oauth2-proxy and ArgoCD Dex). See [docs/secrets.md](docs/secrets.md).
- **Telegram `chat_id`** — set it in `charts/monitoring/values.yaml` (only the
  bot token is a secret).

> ⚠️ **Back up the controller's private key** — losing it makes every committed
> `SealedSecret` permanently unrecoverable:
>
> ```bash
> kubectl get secret -n kube-system \
>   -l sealedsecrets.bitnami.com/sealed-secrets-key -o yaml > sealed-secrets-key.backup.yaml
> ```
>
> Store that file **off** the repo (it is the master decryption key). Full
> rotation, adoption, and re-seal workflow in [docs/secrets.md](docs/secrets.md).

Log in to the ArgoCD UI at `argocd.agu.com.ar` to watch everything converge —
click **Log in via Google**. The built-in local `admin` account is disabled
(`admin.enabled: "false"` in `charts/argocd/values.yaml`), so sign-in is
Dex/OIDC only; your Google account ID must be mapped to `role:admin` there
(`rbac.policy.csv`, by ID rather than email because this repo is public). The `argocd` CLI still works with
`argocd login argocd.agu.com.ar --sso`.

### 5 – Customise values

Hosts and email are already set for `agu.com.ar`. If you fork to another
domain/repo, edit the `repoURL` in `apps/*.yaml` and the values below:

| Chart | Key values to change |
|---|---|
| `charts/traefik-config/values.yaml` | `acme.email`, `dashboard.host`, `googleAuth` (ForwardAuth gate) |
| `charts/oauth2-proxy/values.yaml` | `ingress.host`; the allowed emails are the `oauth2-proxy-allowed-emails` SealedSecret ([docs/secrets.md](docs/secrets.md)) |
| `charts/argocd/values.yaml` | `argo-cd.server.ingress.hostname`, `configs.cm.url`/`dex.config`, `configs.rbac.policy.csv` (admin Google account IDs) |
| `charts/home-assistant/values.yaml` | `ingress.host`, `externalUrl`, `env` (e.g. timezone), `hostNetwork`, `googleAssistant`; device config (ACs/TVs) is versioned under `charts/home-assistant/packages/` |
| `charts/agu-spa/values.yaml` | `ingress.host`, `image` + `content.source` (image vs. placeholder ConfigMap) |
| `charts/psy-sampler/values.yaml` | `ingress.host`, `imagePullSecrets` (`[]` while the GHCR package is public) |
| `charts/cloudflare-ddns/values.yaml` | `domains`, `proxied` |
| `charts/monitoring/values.yaml` | `ingress.host` (Grafana), `blackboxTargets`, Alertmanager `chat_id`, retention/resources |
| `charts/victoria-logs/values.yaml` | `ingress.host`, `victoria-logs-single.server.retentionPeriod`/`retentionDiskSpaceUsage`, PVC `size` |
| `charts/homepage/values.yaml` | `ingress.host`, `config.*` (services/widgets/bookmarks/settings), `serviceDiscovery.enabled` |
| `charts/sealed-secrets/values.yaml` | `image.tag` (keep in sync with `Chart.yaml` appVersion), `resources` |

### 6 – Instant sync (optional Git webhook)

By default ArgoCD polls git every ~3 min. To deploy on push instead, point a
GitHub webhook at the ArgoCD server (already exposed at `argocd.agu.com.ar`).
GitHub signs each delivery and ArgoCD drops any whose HMAC doesn't match the
`argocd-webhook-github` SealedSecret (`charts/argocd`), so the hook carries that
same secret, read back from the cluster:

```bash
gh api -X POST /repos/frodoagu/home/hooks \
  -f name=web -F active=true -f 'events[]=push' \
  -f config[url]=https://argocd.agu.com.ar/api/webhook \
  -f config[content_type]=json \
  -f config[secret]="$(kubectl -n argocd get secret argocd-webhook-github -o jsonpath='{.data.secret}' | base64 -d)"
kubectl -n argocd rollout restart deploy/argocd-server   # see the argocd gotcha in CLAUDE.md
```

## Repository layout

```
.
├── docs/                    # Per-topic guides (secrets, TLS, Home Assistant, Google Assistant)
├── apps/                    # ArgoCD Application manifests
│   ├── root.yaml            # App-of-apps bootstrap entry point
│   ├── traefik.yaml
│   ├── argocd.yaml
│   ├── argocd-image-updater.yaml
│   ├── oauth2-proxy.yaml
│   ├── sealed-secrets.yaml
│   ├── home-assistant.yaml
│   ├── agu-spa.yaml
│   ├── psy-sampler.yaml
│   ├── psy-sampler-previews.yaml # ApplicationSet: one psy-sampler per labelled PR
│   ├── yaskia-spa.yaml      # 2nd SPA — chart lives in the external frodoagu/yaskia repo
│   ├── cloudflare-ddns.yaml
│   ├── monitoring.yaml
│   ├── victoria-logs.yaml
│   ├── homepage.yaml
│   ├── pihole.yaml
│   └── origin-firewall.yaml
├── images/                  # CI-built container images (one dir per image = its build context)
│   ├── home-site/           # agu.com.ar SPA (Vite + React) + Dockerfile → GHCR image
│   ├── psy-sampler/         # psy.agu.com.ar layer sampler (Vite + vanilla JS, Web Audio) → GHCR image
│   └── origin-firewall/     # Debian + nftables/curl base for the firewall DaemonSet → GHCR
└── charts/
    ├── traefik-config/      # HelmChartConfig for the k3s-bundled Traefik (ACME, dashboard, auth)
    ├── argocd/              # Argo CD wrapper (upstream chart)
    ├── argocd-image-updater/ # Argo CD Image Updater wrapper (auto-deploys new SPA image digests)
    ├── oauth2-proxy/        # Google ForwardAuth backend gating the Traefik dashboard
    ├── sealed-secrets/      # Sealed Secrets controller (vendored) — decrypts committed SealedSecrets
    ├── home-assistant/      # Home Assistant Helm chart
    ├── agu-spa/           # nginx serving a static single-page app (apex agu.com.ar)
    ├── psy-sampler/        # nginx serving the psytrance layer sampler (psy.agu.com.ar)
    ├── psy-sampler-previews/ # ApplicationSet + AppProject for the PR previews (pr-<n>-psy.agu.com.ar)
    ├── cloudflare-ddns/     # Cloudflare dynamic-DNS updater
    ├── monitoring/         # VictoriaMetrics + Grafana + blackbox (metrics, RPi temp/throttle, Telegram alerts)
    ├── victoria-logs/      # VictoriaLogs single-node + Vector collector (cluster-wide logs)
    ├── homepage/           # gethomepage start page (dash.agu.com.ar, google-auth gated)
    ├── pihole/             # Pi-hole DNS ad-blocker + LAN DHCP server (hostNetwork)
    ├── wg-easy/            # WireGuard VPN + admin UI (vpn.agu.com.ar, own Google sign-in)
    ├── backups/            # restic CronJobs → Cloudflare R2 (wg-easy DB, Home Assistant backups)
    └── origin-firewall/    # Cloudflare-only origin firewall (nftables DaemonSet, kube-system)
```

> `yaskia-spa` has no `charts/` entry here — its Helm chart and site source live
> in the separate [`frodoagu/yaskia`](https://github.com/frodoagu/yaskia) repo;
> only its ArgoCD `Application` ([apps/yaskia-spa.yaml](apps/yaskia-spa.yaml))
> lives in this repo, pointing ArgoCD at that external chart.

### Application labels & info

Every `apps/*.yaml` carries three labels (filterable in the ArgoCD UI's
Applications sidebar, the CLI and `kubectl`) and a `spec.info` list
(`Description`, plus `Docs` / `Image` where they apply) shown in the app's
Summary panel. Nothing selects on these labels yet — they're for people.

| Label | Values | Meaning |
|---|---|---|
| `agu.com.ar/category` | `gitops`, `networking`, `security`, `observability`, `home-automation`, `web` | What the app is for |
| `agu.com.ar/exposure` | `public`, `own-auth`, `google-auth`, `internal` | Its internet attack surface: reachable with no login, behind its own login, behind the `google-auth` ForwardAuth, or no public route at all |
| `agu.com.ar/blast-radius` | `lan`, `platform`, `app` | What breaks when it's down: the home network, other apps on the cluster, or only itself |

```bash
argocd app list -l agu.com.ar/blast-radius=platform     # what to check first after a reboot/upgrade
kubectl -n argocd get applications -l 'agu.com.ar/exposure in (public,own-auth)'   # unauthenticated surface
kubectl -n argocd get applications -L agu.com.ar/category,agu.com.ar/exposure,agu.com.ar/blast-radius
```

## Releases & commit conventions

Commits follow [Conventional Commits](https://www.conventionalcommits.org/), which
drives automated tagging and releases:

- **Squash-merge only.** The repo allows only squash-merge, and is configured so the
  **PR title becomes the squash commit** on `main`. The PR title therefore **must**
  be a Conventional Commit — [`.github/workflows/pr-lint.yml`](.github/workflows/pr-lint.yml)
  fails the PR otherwise (so `feat: add playlist`, not `add playlist`).
- **Auto tag + release.** On push to `main`,
  [`.github/workflows/release.yml`](.github/workflows/release.yml) reads the
  Conventional Commits since the last tag and cuts the next semver tag + a GitHub
  release (with a conventional-commit changelog):

  | Commit type | Bump |
  |---|---|
  | `feat:` | minor |
  | `fix:` | patch |
  | `feat!:` / `BREAKING CHANGE:` | major |
  | `build:` / `chore:` / `docs:` / Image Updater write-backs | none (no release) |

- **Tags are bookkeeping only** — nothing deploys off them. ArgoCD still syncs
  `main` directly and the SPA image still updates by digest; releases just give a
  human-readable changelog.

Versioning started from a `v0.0.0` genesis tag; the first release is `v1.0.0`.

## Documentation

Per-topic guides live in [docs/](docs/):

- [docs/monitoring.md](docs/monitoring.md) — VictoriaMetrics + Grafana stack: dashboards, Telegram alerts, blackbox probing, Traefik + Pi-hole metrics, operating notes
- [docs/secrets.md](docs/secrets.md) — every secret as a committed `SealedSecret`: the controller-key bootstrap, minting/rotation/adoption, and the off-repo key backup
- [docs/tls.md](docs/tls.md) — Let's Encrypt via the DNS-01 Cloudflare challenge
- [docs/k3s.md](docs/k3s.md) — upgrading k3s: what to check first (the bundled Traefik chart above all), datastore backup, verification, known issues and upgrade history
- [docs/home-assistant.md](docs/home-assistant.md) — config bootstrap, versioned device config (HA packages: split-AC climate via SmartIR/Broadlink, unified webOS+IR TVs + WoL), device discovery (host networking), Bluetooth
- [docs/google-assistant.md](docs/google-assistant.md) — Google Home / `google_assistant` integration runbook
- [docs/lavarropas-candy.md](docs/lavarropas-candy.md) — Candy simply-Fi washer-dryer over its **local** HTTP API (no cloud, no vendor app): finding it via the UDP heartbeat, recovering the XOR key from the device's own traffic, and the `RemTime` unit bug
- [docs/agu-spa.md](docs/agu-spa.md) — static SPA chart + the `images/home-site/` app: dev/tests (Vitest), public vs. private (Google sign-in), image vs. placeholder content, SPA routing fallback
- [docs/psy-sampler.md](docs/psy-sampler.md) — psytrance layer sampler at psy.agu.com.ar: lookahead scheduler, click-free lane fades, editable variants (step grid, piano roll, synths, knobs), delay/reverb, measured mix levels, first-deploy GHCR visibility step, PR previews
- [docs/pihole.md](docs/pihole.md) — Pi-hole DNS ad-blocker + LAN DHCP server: hostNetwork, the static-IP cold-boot requirement, phased rollout, static MAC→IP reservations
- [docs/origin-firewall.md](docs/origin-firewall.md) — Cloudflare-only origin firewall (nftables DaemonSet): block direct-to-public-IP hits on 80/443 below klipper's SNAT, why it can't be a Traefik middleware, and the router-SNAT caveat
- [docs/vpn.md](docs/vpn.md) — WireGuard VPN (wg-easy): DNS-only endpoint, pod network + nf_tables, Google-only sign-in with users kept out of git, adding devices
- [docs/backups.md](docs/backups.md) — nightly restic backups to Cloudflare R2: targets, secrets, alerts, restore
- [docs/email-migration.md](docs/email-migration.md) — **design/runbook (not yet deployed)** for self-hosting `fede@agu.com.ar` off Google Workspace (Stalwart + SES relay)

## Let's Encrypt notes

The bundled Traefik obtains certificates from Let's Encrypt using the **DNS-01**
challenge via Cloudflare (configured in `charts/traefik-config`). DNS-01 is used
because the global HTTP→HTTPS redirect would bounce an HTTP-01 challenge to
`:443` and fail it; DNS-01 needs no inbound port. It requires the
`traefik-cloudflare-token` secret (see [docs/secrets.md](docs/secrets.md)).

ACME certificates are stored in a PersistentVolume (`/data/acme.json`) so they
survive Traefik restarts. Full details and troubleshooting in
[docs/tls.md](docs/tls.md).
