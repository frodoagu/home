# Shelly devices

LAN Shelly relays, and the declarative config the cluster reconciles onto them
([`charts/shelly-config`](../charts/shelly-config)). The devices are **not** a
Kubernetes workload — the chart only ships a reconciler that talks to them over
their local RPC.

## Inventory

| Light | `light.*` (Home Assistant) | Input (wall switch) | IP | Model |
|---|---|---|---|---|
| Puerta Principal | `light.afuera_interruptor_puerta_principal` | `binary_sensor.afuera_interruptor_puerta_principal_entrada_0` | `shelly-puerta-principal.lan` (`.21`) | Shelly 1 Mini Gen4 |
| Puerta Escalera | `light.afuera_interruptor_puerta_escalera` | `binary_sensor.afuera_interruptor_puerta_escalera_entrada_0` | `shelly-escalera.lan` (`.20`) | Shelly 1 Mini Gen4 |

IPs are DHCP reservations in [`charts/pihole`](../charts/pihole). Both devices are
also commissioned into a Matter fabric (Google Home) and picked up by Home
Assistant's Shelly integration.

**Lights, not switches.** A relay knows nothing about its load, so the Shelly
integration exposes it as `switch.*` unless the device's consumption type says
`lights` (`Sys` config `ui_data.consumption_types`, the "Consumption type" setting
in the Shelly app). Then it creates a `light.*` (on/off only) on the same unique id
and drops the switch, and the light counts in the dashboard's **Luces** summary.
`charts/shelly-config` enforces it (`devices[].sys`). Changing the type changes the
entity id's domain: every `switch.*` reference has to move with it. The new
entity keeps none of the old one's registry state (id, name, hidden). Its id is
generated again from the device name: Puerta Principal, whose device was then
named `Luces`, came out as `light.afuera_luces` and had to be renamed back by hand.

## Outdoor lights — wall switches ganged, app independent

The behaviour is **deliberately asymmetric**:

- **App / Google Home / Home Assistant**: each light is a plain, independent
  light. Turning on just one is a normal thing to do.
- **Either wall switch**: drives **both** lights, as an idempotent toggle — if
  either light is off, a flip turns **both on**; only with both already on does a
  flip turn them off. A mixed state left by the app is first normalised to "both
  on", and the next flip turns them off.

It is implemented **on the devices**, in
[`charts/shelly-config/scripts/luces-afuera.js`](../charts/shelly-config/scripts/luces-afuera.js):

1. Both relays run with `in_mode: "detached"`, so a wall switch does **not** drive
   its own relay — it is reduced to a pure input signal.
2. The script reacts to that input, reads the peer's relay over RPC, and sets
   both. The same file goes to both devices unedited: each matches its own MAC
   against `DEVICES` and derives who the peer is.
3. `initial_state: "restore_last"` brings both back to their last (in-sync) state
   after a power cut, rather than to each wall switch's position — which means
   nothing once the input is detached.

**Why on the devices and not in Home Assistant.** An HA automation on the same
inputs works, but it dies with HA: `detached` leaves the relay with no local path,
so every HA restart — including the pod roll that *any* change to a HA package
triggers — leaves the wall switches dead. On the device it keeps working with HA
down, and it is faster (no round trip). HA and Google Home still see two ordinary
lights and drive them independently.

**Degraded mode.** If the peer does not answer (powered off, rebooting, no
network) the script falls back to toggling its own light. Worst case equals a
plain wall switch, never a dead one.

## How they show up in Home Assistant

Two devices in the `afuera` area, one light each, both visible. The auto-generated
dashboard (**home** strategy) builds one group **per device**, titled with the
device name, so they render as two groups. The names live in HA's registries
(`.storage`, not git):

| Device (`name_by_user`) | Light |
|---|---|
| **Luz principal** | `light.afuera_interruptor_puerta_principal` |
| **Luz escalera** | `light.afuera_interruptor_puerta_escalera` |

The `switch.…_luces_afuera` entity on each device is the Shelly integration's
switch for the `luces-afuera` script (running or stopped), not a light. Turning
it off only lasts until the next reconcile, which starts the script again.

Since HA 2026.12 each relay also has *Tiempo total de funcionamiento* (hours
on), *Ciclos de conmutación* (relay wear) and *Origen del último comando*
(button, script, HTTP, app...), which tells the gang script's toggles apart
from the app's. The integration creates them disabled; they were enabled by
hand in the entity registry (`sensor.afuera_luz_{principal,escalera}_*`).
*Bloqueo de entrada* stays disabled: input settings belong to shelly-config, and
a locked input would leave the wall switch dead.

A single **Luces** group with two tiles used to come from a template helper
attached to one device that mirrored the other relay, with the real relay hidden
(why a package entity can't do that:
[gas-mopeka.md §2.1](gas-mopeka.md#21-cómo-queda-agrupado-en-el-dashboard-gas-no-otras)).
It went away with the switch→light change and isn't coming back.

## Gotchas (hard-won — don't re-investigate)

- **Exactly ONE controller may act on the input.** This bit us: an HA automation
  and the device script were both reacting to the same wall switch, each doing
  the toggle. The symptom was maddeningly intermittent — sometimes right,
  sometimes the lights blinked off and came straight back on — because the
  outcome depended on which controller won the race and whether the other one
  read the relays before or after the first had written them. There is no
  debounce that fixes two controllers; delete one. If you ever want the logic in
  HA instead, remove the script (or `enable: false` it) in the same change.
- **Scripts must be pure ASCII.** The device mangles multi-byte UTF-8 on upload:
  accents in *comments* are enough to corrupt the source, and it then fails at
  runtime with a `ReferenceError` pointing at an innocent line several functions
  away. `reconcile.py` refuses to upload non-ASCII rather than let that happen.
- **Never trust `Script.PutCode`.** It takes the code in chunks; slice by BYTES,
  and always read the code back with `Script.GetCode` and compare. A silently
  truncated upload looks like a device that "runs" a broken script.
- **One actuation = one `toggle` event.** Measured on this hardware with an
  instrumented build. If you see behaviour that looks like a double event,
  suspect a second controller (see above) before adding a debounce.
- **`enable` vs `running` are different things.** `enable` is autostart-on-boot,
  `running` is the live state. A device that reboots with `enable: false` comes up
  silent; the reconciler pins both.
- **Pods reach the devices directly.** No host networking needed for the
  reconciler — a normal pod routes to `192.168.0.0/24` fine.
- **Names here, IPs there — on purpose.** The reconciler addresses each device by
  its Pi-hole reservation name (`shelly-escalera.lan`), so a renumbering is one
  line in `charts/pihole`. The other two consumers deliberately keep the raw IP:
  - **`luces-afuera.js`** runs *on the device*, and the whole point of that is
    surviving HA (and the Pi) being down. Resolving a name would put Pi-hole back
    on the critical path of every actuation.
  - **`charts/shelly-proxy`** feeds nginx a literal `proxy_pass`, which nginx
    resolves **at startup** — an unresolvable name means the pod refuses to start,
    so a cold cluster boot would CrashLoop shelly-proxy until Pi-hole is serving.
    Switching it would mean a `resolver` directive plus `proxy_pass` through a
    variable (runtime resolution, 502 instead of a crash).

## How the config gets there (`charts/shelly-config`)

[`files/reconcile.py`](../charts/shelly-config/files/reconcile.py) reads the live
device config, compares it against `values.yaml`, and writes **only on drift**. A
clean run prints `in sync` and touches nothing. Per device it enforces the
declared `Switch.SetConfig` keys, then makes sure each declared script is
uploaded (verified by readback), enabled and running.

It runs two ways:

- **PostSync hook Job** — applies a git change immediately, right after ArgoCD
  updates the ConfigMaps.
- **CronJob** (default every 30 min) — self-heal, so a factory reset or a setting
  changed by hand in the Shelly app comes back on its own, in the same spirit as
  ArgoCD's `selfHeal`.

```bash
# what the last sync did
kubectl -n shelly-config logs job/shelly-config-sync

# force a reconcile now
kubectl -n shelly-config create job --from=cronjob/shelly-config shelly-reconcile-manual
kubectl -n shelly-config logs job/shelly-reconcile-manual

# what a device actually has
curl 'http://shelly-escalera.lan/rpc/Switch.GetConfig?id=0'
curl 'http://shelly-escalera.lan/rpc/Script.List'
```

Adding a device or a script is a `values.yaml` edit (plus the `.js` under
`scripts/`); nothing else. A failed run exits non-zero so the Job shows `Failed`
rather than burying it in logs.

**To undo the gang entirely:** drop the device from `devices:` in `values.yaml`
(the reconciler stops managing it — it does not clean up), then set
`in_mode: "follow"` on each device so each wall switch drives its own light again,
and delete the script:

```bash
CFG='%7B%22id%22%3A0%2C%22in_mode%22%3A%22follow%22%7D'
curl "http://shelly-escalera.lan/rpc/Switch.SetConfig?id=0&config=$CFG"
curl 'http://shelly-escalera.lan/rpc/Script.Delete?id=1'
```

## Reaching the devices from outside (`charts/shelly-proxy`)

`charts/shelly-config` only reconciles config *onto* the devices — it does not
expose them. External access lives in a separate app,
[`charts/shelly-proxy`](../charts/shelly-proxy), at **`https://shelly.agu.com.ar`**,
gated by the `google-auth` ForwardAuth (Google sign-in, oauth2-proxy allowlist),
and its hostname is in `charts/cloudflare-ddns`. It's linked from the site's
private section (`images/home-site`) and the homepage dash.

An nginx pod does two things on that host:

- serves a small self-hosted **control panel** at `/` (on/off + status per light);
- reverse-proxies **one PathPrefix per device** — `/escalera/…` → `192.168.0.20`,
  `/principal/…` → `192.168.0.21` — so `/<path>/rpc/<Method>` hits the device's
  `/rpc/<Method>`. These stay raw IPs, not `.lan` names (see the gotcha above).

**Why a custom panel and not the device's own web UI:** the Shelly Gen4 admin UI
drives the device over a *hardcoded* `ws://…/rpc` WebSocket (`"ws://"+location.host`,
no `wss://` fallback). Served over HTTPS the browser blocks that socket as mixed
content, so the native UI loads but is dead — no state, no toggles. The plain HTTP
RPC (`GET /rpc/Switch.GetStatus`, `Switch.Set`) works fine through the proxy, so the
panel speaks *that* from the **same origin** — no CORS, no mixed content, and the
google-auth cookie applies for free.

These devices have their own auth disabled (`auth_en:false`), so google-auth on
`shelly.agu.com.ar` is the **only** gate in front of them from the outside. Adding
a device is a `devices:` edit in
[`charts/shelly-proxy/values.yaml`](../charts/shelly-proxy/values.yaml) (path +
label + host); the panel and the nginx routes are generated from it. The panel
only ever sends explicit, user-initiated `Switch.Set` calls, so it does not create
a second competing controller (see the "exactly one controller" note above).

```bash
# hit a device's RPC through the proxy (after signing in)
curl 'https://shelly.agu.com.ar/escalera/rpc/Switch.GetStatus?id=0'
```
