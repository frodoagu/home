# Documentation

Deeper guides for this home-lab. Start with the top-level [README](../README.md)
for the stack overview and bootstrap; come here for per-topic detail.

| Doc | What it covers |
|---|---|
| [secrets.md](secrets.md) | Every secret committed as a `SealedSecret` (none in plaintext): controller-key bootstrap, minting/rotation/adoption, off-repo key backup |
| [tls.md](tls.md) | Let's Encrypt via the **DNS-01** Cloudflare challenge, and how `acme.json` is persisted |
| [monitoring.md](monitoring.md) | VictoriaMetrics + Grafana stack: custom dashboards, Telegram alerts, blackbox uptime/TLS probes, Traefik + Pi-hole metrics, operating notes |
| [home-assistant.md](home-assistant.md) | Home Assistant chart specifics: config bootstrap, device discovery (host networking), Bluetooth, IR air conditioners (SmartIR + Broadlink) |
| [gas-mopeka.md](gas-mopeka.md) | Nivel del tubo de 45 kg con un sensor Mopeka Pro Check Universal vía Bluetooth nativo de HA: por qué (a diferencia del M1001 revertido) no hace falta ESPHome, calibración, filtrado del eco doble cerca del fondo, efectos térmicos y alertas por Telegram |
| [google-assistant.md](google-assistant.md) | End-to-end runbook for the Google Home / `google_assistant` integration |
| [agu-spa.md](agu-spa.md) | SPA chart: how `images/home-site/` ships via GHCR + Image Updater, image vs. placeholder content, SPA routing fallback |
| [fractal-lab.md](fractal-lab.md) | Fractal Lab at `agu.com.ar/app/fractal-lab`: the 2D Mandelbrot (GPU float32, then CPU doubles deeper), the Mandelbulb explorer and flights, and the music visuals Trance Lab opens in a window (postMessage protocol, director, motion, shaders) |
| [psy-sampler.md](psy-sampler.md) | Sampler de capas de psytrance en `psy.agu.com.ar`: scheduler con lookahead, cambios sin clics (lanes con fade), tabla de capas, niveles medidos, paso manual de visibilidad del paquete GHCR |
| [pihole.md](pihole.md) | Pi-hole as DNS ad-blocker + LAN DHCP: hostNetwork, the static-IP cold-boot chicken-and-egg, phased rollout, MAC→IP reservations |
| [vpn.md](vpn.md) | WireGuard VPN (wg-easy) at `vpn.agu.com.ar` / `wg.agu.com.ar`: pod network + nf_tables, Google-only sign-in with users kept out of git, adding devices on Android/Windows/Linux |
| [backups.md](backups.md) | Nightly restic backups to Cloudflare R2 (wg-easy database, Home Assistant's own backups): targets, secrets, alerts, restore |
| [email-migration.md](email-migration.md) | **Design / migration runbook (not yet deployed)** — self-hosting `fede@agu.com.ar` off Google Workspace (Stalwart + AWS SES relay) |
