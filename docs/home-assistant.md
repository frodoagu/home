# Home Assistant

Chart: [`charts/home-assistant`](../charts/home-assistant). Deployed by ArgoCD
from [apps/home-assistant.yaml](../apps/home-assistant.yaml), reachable at
`https://home.agu.com.ar`.

This page covers the non-obvious bits of the chart. For the Google Home
integration see [google-assistant.md](google-assistant.md).

## Config bootstrap (init container)

Home Assistant **owns** `/config/configuration.yaml` — it writes
`default_config:` and friends on first boot and rewrites the file as you change
things in the UI. The chart therefore never replaces that file. Instead, an init
container (`ensure-config` in
[templates/deployment.yaml](../charts/home-assistant/templates/deployment.yaml))
*idempotently ensures* only the few blocks the deployment needs, using `printf`
so the written YAML is correct regardless of template indentation:

1. Seeds a minimal `default_config:` only if no config file exists yet (so a
   fresh PVC still boots with the default integrations enabled).
2. Appends `homeassistant: external_url:` from `.Values.externalUrl`, guarded so
   it never creates a duplicate top-level `homeassistant:` key.
3. Ensures `homeassistant: packages: !include_dir_named packages` (inserted under
   the existing `homeassistant:` block via `awk`, or appended fresh) so HA merges
   the versioned `/config/packages` ConfigMap — see [Versioned config](#versioned-config-ha-packages).
4. Appends the `google_assistant:` block when that integration is enabled
   (including the `entity_config` exposure hides from `.Values.googleAssistant.entityConfig`).

It does **not** write an `http:` block anymore — see
[`trusted_proxies`](#trusted_proxies-and-host-networking) below.

Each block is written **once** and skipped if already present. To change a block
after first sync, edit it in `/config/configuration.yaml` (or delete the block
and restart the pod to let the init container regenerate it).

## Versioned config (HA packages)

The hand-authored declarative config — the **AC `climate:` entities, the TV
`media_player:` (IR + unified), the TV `script:`s, the WoL `automation:`s, and the
`smartir:`/`wake_on_lan:` activations** — lives in git as **[Home Assistant
packages](https://www.home-assistant.io/docs/configuration/packages/)**, not by
hand on the PVC. HA still **owns** `configuration.yaml`; packages are the supported
way to add config-as-code alongside it (a previous attempt to own the whole
`configuration.yaml` from a ConfigMap broke — see *"Why not a ConfigMap?"* below).

How it works:

- YAML files under [`charts/home-assistant/packages/`](../charts/home-assistant/packages/)
  (`aspiradora.yaml`, `chicos.yaml`, `climate.yaml`, `gas.yaml`, `lavarropas.yaml`,
  `luces_adentro.yaml`, `luces_afuera.yaml`, `luces_bano.yaml`, `luces_colores.yaml`, `luces_llave.yaml`,
  `presencia.yaml`, `salud.yaml`, `simulacion_presencia.yaml`, `tv.yaml`, `velador_dormitorio.yaml`,
  `weather.yaml`) are globbed into a ConfigMap
  (`templates/configmap-packages.yaml`, same pattern as the monitoring dashboards)
  and mounted **read-only** at `/config/packages/`.
- The init container ensures `homeassistant: packages: !include_dir_named packages`
  in `configuration.yaml`, so HA loads every file in that dir as a package and
  **merges** it into the main config. Toggle with `.Values.packages.enabled`.
- **The filename is the package name, and it must be a valid slug** — letters,
  digits and `_` only. `!include_dir_named` names each package after its file, so
  `luces-afuera.yaml` is rejected whole with *"invalid slug luces-afuera (try
  luces_afuera)"* and **the package silently doesn't load**: HA starts fine,
  everything else works, that one file's entities just never appear. Use `_`, not
  `-`. Nothing catches this before deploy — schema validation passes because the
  file's *contents* are valid; only HA's own package loader looks at the name.
  (Note this is the opposite of the repo's file-naming habit elsewhere —
  `luces-afuera.js` on the Shelly devices keeps its hyphen.)
- Because they're merged (not owned), package config **coexists** with HA's own
  files: `script:`/`automation:` from the packages load *alongside* anything you
  create in the UI (which still writes to the PVC's `scripts.yaml`/`automations.yaml`).
  The package entries are **read-only in the UI** (they're not in those files).

**Consequence for a fresh `/config` PVC:** climate/media_player/scripts/automations
now come back **automatically** from git — no re-adding by hand. What still lives
only in `.storage` (and must be recreated) is the *stateful* stuff the UI owns:
the webOS/Broadlink **config entries** (re-pair the devices), the **network
settings** (`use_x_forwarded_for`/`trusted_proxies` — see
[`trusted_proxies`](#trusted_proxies-and-host-networking)), entity **hides**
(`hidden_by`) and any **disables**. SmartIR re-downloads its code JSONs on first
use as before. The **dashboards** come back from git too — see below.

**Editing the versioned config:** change the file under `charts/home-assistant/packages/`
and let ArgoCD sync (the ConfigMap update propagates to the mount; HA picks it up on
its next restart). Do **not** hand-edit these blocks in `/config/configuration.yaml`
anymore — they're no longer there.

> **Migration gotcha (one-time).** When these blocks moved out of
> `configuration.yaml` into packages, the live PVC copy had to be stripped of the
> now-duplicated `climate:`/`media_player:`/`smartir:`/`wake_on_lan:` keys and the
> `scripts.yaml`/`automations.yaml` entries **before** the pod rolled with the
> packages mounted — otherwise HA sees the same entities twice (duplicate
> `unique_id`s, and a fatal duplicate `script` key). Order: strip the PVC first
> (the running pod keeps its in-memory config), then deploy.

## Versioned dashboards

The custom dashboards are **YAML mode**, read from git:
[`charts/home-assistant/dashboards/`](../charts/home-assistant/dashboards/) is
mounted read-only at `/config/dashboards` and registered through a single line the
init container appends to `configuration.yaml`:

```yaml
lovelace: !include dashboards/lovelace.yaml
```

`lovelace.yaml` is **generated** into the same ConfigMap from
`.Values.dashboards.items`, so adding a dashboard is a values entry plus a file —
no rewrite of `configuration.yaml`, which is what the `!include` buys. (The
`google_assistant:` block, appended verbatim, is the counter-example: it only
applies on a fresh `/config`.) A `checksum/dashboards` annotation rolls the pod on
any change, same as the packages one.

What this trades away: **a YAML-mode dashboard cannot be edited from the UI.** The
edit pencil is gone and changes go through git. The default *Overview* dashboard
stays in storage mode, its only mode since HA removed `lovelace: mode:`, so it
stays editable and the UI is not read-only everywhere.

Two rules the schema itself enforces — `url_path` **must contain a hyphen**
(hence `aires-panel`, not `aires`) and `filename` is relative to `/config`.

> **Migrating one from storage mode:** delete the storage dashboard first
> (`lovelace/dashboards/delete` over the WebSocket API, or Settings → Dashboards).
> A YAML dashboard cannot claim a `url_path` that a storage dashboard already
> holds, and the config schema does not catch the collision — it shows up at
> runtime as the dashboard simply not appearing.

> Fresh-PVC recovery: nothing to do for the dashboards themselves. Re-add the
> custom card **resource** the TV pad needs (see below) — resources are still
> `.storage`.

## Marketplace and custom components

Since 2026.11 the Marketplace is part of Home Assistant and replaces the HACS
custom integration, so the chart installs nothing: a fresh PVC sets it up on its
own. Home Assistant no longer loads `custom_components/hacs` and deletes it once
the Marketplace has adopted its data.

Custom components (SmartIR, Blueprint Studio, Xiaomi Miot, Xiaomi Home) live on
the PVC, outside git, so `helm template` says nothing about them. Before a Home Assistant bump, run the
new image's `check_config` offline against the rendered chart plus the PVC's
`custom_components`:

```bash
docker run --rm --network none -v "$PWD/config":/config --entrypoint python3 \
  ghcr.io/home-assistant/home-assistant:<new> \
  -m homeassistant --script check_config --config /config
```

A component can need a release the Marketplace only installs once Home Assistant
is already on the new version. SmartIR did at 2026.11: 1.18.1 can't load on it and
1.18.2's `hacs.json` refuses anything older. In that case copy the release's files
onto the PVC before the bump, or the ACs stay missing until a second restart.

> Why not a ConfigMap? An earlier design copied a whole `configuration.yaml` from
> a ConfigMap on first run. It was effectively dead on any existing install, and
> on a fresh PVC it would have produced a broken HA (no `default_config`, only a
> `10.0.0.0/8` trusted proxy). The init-container approach replaced it.

## `trusted_proxies` and host networking

HA sits behind Traefik, so it must trust the proxy's source IP to honour
`X-Forwarded-For` — without it every request looks like it came from the node
and the login IP-ban / rate-limit buckets are meaningless. Because the pod runs
with `hostNetwork: true` (below), the source IP HA sees for proxied requests is
the node/pod IP, so it trusts the cluster + LAN ranges:

```text
use_x_forwarded_for: true
trusted_proxies: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16
```

**This is UI state, not YAML.** Since **2026.8** the `http` integration is a
config flow: HA imported the old `http:` block into a config entry
(`/config/.storage/http`, `yaml_migration_done: true`) and now raises a
deprecation repair for any `http:` block left in `configuration.yaml`
(*"stops working in 2027.2.0"*). The settings live in **Settings > System >
Network**, and nothing in git can set them — a config entry only exists in
`.storage`. So the init container no longer writes the block, and:

- **On a fresh `/config` PVC** (or a restore from before the migration) this is a
  manual post-onboarding step: set the two fields in the UI, like the
  webOS/Broadlink re-pairing above.
- **Removing the block is a one-time PVC edit** — the import already happened, so
  deleting it changes no behaviour:

  ```bash
  kubectl -n home-assistant exec deploy/home-assistant -c home-assistant -- python -c "
  import re, shutil
  p = '/config/configuration.yaml'
  shutil.copy(p, p + '.bak-http')
  s = open(p).read()
  out = re.sub(r'\n\nhttp:\n(?:[ \t].*\n)*', '\n', s)
  assert out != s and '\nhttp:' not in out
  open(p, 'w').write(out)"
  ```

  **Order matters**: strip the PVC *without* restarting (the running pod keeps
  its in-memory config), and only let the pod roll once the init-container change
  above is on `main` and synced. Restart against the old init container and it
  re-appends the block, because its guard is `grep -q "trusted_proxies:"`.

`externalUrl` (`https://home.agu.com.ar`) is still set from git so HA knows its
canonical public URL and avoids redirect loops behind the proxy.

## Device discovery — `hostNetwork: true`

Most discovery protocols are link-local multicast/broadcast and **cannot cross
the pod overlay network into the physical LAN**:

- mDNS / Zeroconf — `224.0.0.251:5353`
- SSDP — `239.255.255.250:1900`
- DHCP discovery — broadcast

So the pod runs with `hostNetwork: true`, which puts HA directly on the Pi's LAN
(its pod IP becomes the node IP). `dnsPolicy: ClusterFirstWithHostNet` is set
alongside it so cluster DNS keeps working while sharing the host netns.

Implications:
- HA binds port `8123` directly on the node — nothing else may use it.
- Devices must be on the **same L2 subnet/VLAN** as the Pi. Across VLANs you also
  need an mDNS reflector/repeater on your router.

## Bluetooth

Containerised HA talks to the host's **BlueZ** daemon over D-Bus rather than to
the `hci` adapter directly. Two things make it work:

1. The host D-Bus socket is mounted into the pod (`/run/dbus`, via
   `extraVolumes`/`extraVolumeMounts` in
   [values.yaml](../charts/home-assistant/values.yaml)).
2. The container is granted `NET_ADMIN` and `NET_RAW` capabilities
   (`.Values.securityContext`), which HA's Bluetooth integration needs to manage
   the adapter (active scanning, automatic adapter recovery). Without them the
   logs show *"Missing NET_ADMIN/NET_RAW capabilities for Bluetooth management"*.

Requires `hostNetwork: true` and a working `bluetooth`/`bluez` service on the Pi.

### BLE proxies

The Pi's own adapter does not reach the whole house, so two ESP32s relay
advertisements over WiFi. They only **forward** packets — every device is still
decoded by its own HA integration, so adding a proxy never needs a code change
on the ESP32 side.

| Proxy | Firmware | Where it lives |
|---|---|---|
| `BLE Proxy` (`30:76:F5:E6:AB:38`) | ours — [`esphome/ble-proxy.yaml`](../esphome/ble-proxy.yaml) | kitchen, in range of the gas tank |
| `Bluetooth Proxy 4a0670` (`D4:D4:DA:4A:06:70`) | the prebuilt one from esphome.io's web installer — no YAML in this repo, it is not ours to build | bedroom |

What currently arrives through them: the **Mopeka** gas sensor (integration
`mopeka`, see [gas-mopeka.md](gas-mopeka.md)) and the two **BTHome/ATC**
thermometers (living room + bedroom). Passive scanning is enough for all three —
they broadcast, nothing connects to them, which is why `ble-proxy.yaml` runs
`active: false` on both the tracker and the proxy.

Our proxy's config was reconstructed from the validated copy ESPHome leaves in
the (gitignored) `esphome/.esphome/` after a build — the original never made it
into git. It is byte-for-byte equivalent to what is flashed, so re-flashing it
changes nothing:

```bash
esphome config esphome/ble-proxy.yaml   # validar
esphome run esphome/ble-proxy.yaml      # flashear / OTA
```

One leftover: the WiFi-signal sensor kept an old entity_id
(`sensor.gas_tubo_wifi`) from a previous name of the device.

## Matter

HA's `matter` integration is only a client: the Matter controller (fabric,
commissioning, subscriptions) is a separate server it drives over a WebSocket.
HA OS ships it as an add-on; here it is `home-assistant-matter-server`, a
Deployment in this chart
([`templates/matter-server.yaml`](../charts/home-assistant/templates/matter-server.yaml),
`matterServer` in values) running **matterjs-server**. That replaced
python-matter-server, archived in 2026, and speaks the same API, so HA doesn't
know the difference.

- **hostNetwork**, like HA: Matter is IPv6 link-local plus mDNS on the LAN.
  `PRIMARY_INTERFACE=eth0`, because the node also has `cni0`, `flannel.1` and a
  veth per pod. The Pi has no global IPv6 address and Wi-Fi Matter devices
  don't need one: on the same LAN they talk link-local. Thread devices are
  reached through the border router's `wpan0` on the same host
  ([Thread](#thread)).
- **Localhost only** (`LISTEN_ADDRESS=127.0.0.1`). The WebSocket has no auth and
  can unlock the front door, and hostNetwork would otherwise put it on the LAN.
  HA's config entry points at `ws://127.0.0.1:5580/ws`. That URL is `.storage`
  state: on a fresh PVC add the Matter integration and type it in.
- **Fabric in HA's volume** (`/config/matter-server`, a subPath), so HA's
  nightly backup, and from there restic to R2, carries it. Losing it means
  pairing every Matter device again. An init container hands the directory to
  uid 1000, the image's user.
- **Its own Deployment**, so a package change that rolls HA doesn't restart it
  and drop every device's subscription.
- Its dashboard (nodes, logs, log level) is on the same port:
  `kubectl -n home-assistant port-forward deploy/home-assistant-matter-server 5580`,
  then <http://localhost:5580>.

**Adding a device that is already in another app** (Matter multi-admin): open a
pairing window from the vendor's app, which shows an 11-digit code, valid for a
few minutes. Then either:

- the HA app on an Android phone on the home Wi-Fi: *Settings > Devices &
  services > Add device > Add Matter device*, answer that it's already in
  another app and type the code; or
- the WebSocket API (`scripts/` has no wrapper; any HA WS client works):
  `{"type": "matter/commission", "code": "<code>", "network_only": true}`.

## Thread

The front-door lock's Matter runs over **Thread**, not Wi-Fi: the pairing
window Mi Home opens only advertises over Bluetooth, and the HA app then asks
for a Thread border router. That is `home-assistant-otbr`
([`templates/otbr.yaml`](../charts/home-assistant/templates/otbr.yaml), `otbr`
in values): OpenThread's own `openthread/border-router` image, driving an
**ESP32-C6 on the Pi's USB** as its radio. The Pi has no 802.15.4 radio.

- **The radio** is the C6 running ESP-IDF's `examples/openthread/ot_rcp`,
  built unchanged for `esp32c6` (UART0 at 460800 baud, RCP API 11 with IDF
  v6.1.1). The board shows up as two serial ports behind one connector: its
  CH343 (UART0, the radio) and the chip's own USB. So the chart mounts it by
  id (`otbr.radio.device`), and another board means another id. To rebuild:
  `idf.py set-target esp32c6 build` in that example inside
  `espressif/idf:v6.1.1`, then `esptool write-flash` through the CH343 port
  (the chip's USB port hung at `Connecting...`). A firmware whose RCP API is
  too old or too new for the image shows up as an otbr-agent startup error.
- **hostNetwork and privileged**: `wpan0`, its routes and the image's
  ip6tables/ipset rules live on the host, next to the Matter server that
  reaches Thread devices through them. The image adds its rules at start and
  removes them on exit (it also accepts IPv4 forwarding in and out of `eth0`,
  for NAT64). An init container sets `net.ipv6.conf.all.forwarding=1`, so a
  phone on the LAN reaches Thread devices through the Pi. `accept_ra` on
  `eth0` stays 0: the router's RAs would give the Pi a public IPv6 address.
- **Localhost only**: the REST API (`127.0.0.1:8081`, HA's `otbr` entry,
  `.storage`) can replace the Thread network, and the web UI moves to
  `127.0.0.1:8082` because 8080 is Pi-hole's.
- **The network in HA's volume** (`/config/otbr`), inside HA's nightly backup.
  Losing it means joining every Thread device again.

**Pairing a Thread device**: HA's Thread integration must list this border
router's network as preferred. Then, on the phone, *HA app > Settings >
Companion app > Troubleshooting > Sync Thread credentials*, and *Add Matter
device* as for any other Matter device.

## Air conditioners (SmartIR + Broadlink)

The three split ACs (living room + bedroom + kitchen) are IR-controlled via **Broadlink RM4
mini** blasters and the **[SmartIR](https://github.com/smartHomeHub/SmartIR)**
custom component (installed through the Marketplace). The `climate:` entities are **versioned in
git** as an HA package ([`packages/climate.yaml`](../charts/home-assistant/packages/climate.yaml),
see [Versioned config](#versioned-config-ha-packages)); the Broadlink pairing and
SmartIR code cache still live on the PVC. Treat this section as the recovery runbook.

**What lives where:**

- **Broadlink devices** — added via the HA UI (Settings → Devices → Broadlink).
  They register as `remote.*` entities — all four are addressed **by IP**, not by
  the `<name>.lan` record Pi-hole publishes for their reservation: the integration
  is config-flow (its host lives in `.storage`, not git) and its DHCP discovery
  rewrites that host with an IP anyway.
  - `remote.control_living` — living-room blaster (`192.168.0.31`)
  - `remote.control_dormitorio` — bedroom blaster (`192.168.0.30`)
  - `remote.broadlink_cocina` — kitchen blaster (`192.168.0.32`)
  - `remote.broadlink_chicos` — kids' room blaster (`192.168.0.33`)
  - Learned commands (if any) persist in `/config/.storage/broadlink_remote_<mac>_codes`.

  **Add the DHCP reservation *before* pairing the device.** The config entry stores
  a literal IP and the integration declares `supports_reconfigure: false`, so there
  is no reconfigure step and no UI field to edit. HA's DHCP discovery does **not**
  rescue this: the kids' blaster was paired on a pool address, the `.33` reservation
  landed later, the device took it on its next lease — and the entry stayed on the
  old address in `setup_retry` while `climate.aire_chicos` blasted into the void.
  The only fix is to **delete the config entry and re-add it** at the reserved
  address (`DELETE /api/config/config_entries/entry/<id>`, then drive the flow again
  with the same name). Deleting the entry takes its entity registry rows with it, so
  re-adding under the identical name reclaims the same `remote.*` entity id — no
  `_2` suffix and no edit to `controller_data`.
- **SmartIR** — `/config/custom_components/smartir` (via the Marketplace). Device-code JSONs
  are cached under `codes/climate/` and auto-downloaded from the SmartIR repo on
  first use.
- **`climate:` blocks** — versioned in
  [`packages/climate.yaml`](../charts/home-assistant/packages/climate.yaml)
  (merged via HA packages; no longer hand-edited in `configuration.yaml`):

  ```yaml
  climate:
    - platform: smartir
      name: "Aire Living"
      unique_id: aire_living
      device_code: 1382              # Midea MSY-12HRDN1 (BGH Silent Air)
      controller_data: remote.control_living
      temperature_sensor: sensor.atc_29a8_temperatura
      humidity_sensor: sensor.atc_29a8_humedad
    - platform: smartir
      name: "Aire Dormitorio"
      unique_id: aire_dormitorio
      device_code: 5140              # Mitsubishi Electric MSC-A12WV
      controller_data: remote.control_dormitorio
      temperature_sensor: sensor.dormitorio_atc_b6d2_temperatura
      humidity_sensor: sensor.dormitorio_atc_b6d2_humedad
    - platform: smartir
      name: "Aire Cocina"
      unique_id: aire_cocina
      device_code: 1382              # Midea MSY-12HRDN1 (BGH Silent Air) — same unit as the living room
      controller_data: remote.broadlink_cocina
      # No ATC BLE thermometer in the kitchen yet, so no temperature/humidity sensor.
    - platform: smartir
      name: "Aire Chicos"
      unique_id: aire_chicos
      device_code: 3340              # Wide WDS12ECO — the Philco iView's actual protocol
      controller_data: remote.broadlink_chicos
  ```

  The `sensor.*_temperatura`/`_humedad` entities are the per-room ATC BLE
  thermometers (Xiaomi/ATC), which SmartIR shows on the thermostat card as the
  real ambient reading (the IR AC reports nothing back). Neither the kitchen nor
  the kids' room has an ATC thermometer, so `Aire Cocina` and `Aire Chicos` run
  without one (their cards show no ambient reading until a sensor is added).

**Finding the right `device_code`.** No AC in this house matches its labelled brand:

- **Bedroom** — branded *Philco*, but the Philco code (`3000`) never worked; it's
  a **rebranded Mitsubishi Electric**. `5140` (MSC-A12WV) is the winner. It was
  found as the Mitsubishi sibling of `1126`, which powered the unit on/off but had
  the wrong temperature table.
- **Living room** — a *BGH Silent Air*, which is **OEM Midea** (the SmartIR Midea
  RG-series codes are BGH's remotes). `1382` (MSY-12HRDN1) works with full modes.
- **Kids' room** — branded *Philco* like the bedroom, but a **different OEM**: the
  two Philcos share nothing on the wire. `3340` (*Wide WDS12ECO*) is the winner,
  confirmed on the unit by blasting raw frames through `remote.send_command` (heat
  20, heat 25, cool 24 and off all land, so both mode nibbles and the temperature
  table are right). SmartIR's one Philco-branded code, `3000`, is the right
  protocol family but ships no `heat`.

When the labelled brand fails, don't guess by brand — compare the **IR waveform**.
Two codes are the same protocol/OEM when their Broadlink packets share the same
**leader timing** and **frame length** (pulse count); the matching sibling with a
fuller/correct command table is the one to keep (e.g. `1382` was picked over the
bare `1381` because both share an identical on/off waveform but `1382` adds
`dry`/`heat_cool`/`fan_only` + auto fan).

### Reading the protocol off the remote

Comparing candidate codes against each other needs a code that already *partially*
works. When nothing works, take the reference from the **physical remote** instead
— one button press identifies the OEM outright:

1. **Capture.** `remote.learn_command` on the blaster in that room
   (`device: <anything>`, `command: <anything>`, `command_type: ir`), then press the
   button at the blaster within 30 s. The base64 lands in
   `/config/.storage/broadlink_remote_<mac>_codes` — the service returns success
   whether or not anything was learned, so always read that file back.
2. **Decode the Broadlink packet.** Byte 0 `0x26` = IR, byte 1 repeat, bytes 2-3
   length (LE); then one tick per byte, or `0x00` + two bytes big-endian for values
   over 255. A tick is `8192/269` ≈ **30.45 µs**.
3. **Signature.** Leader mark/space + pulse count. It is enough to pick the OEM out
   of all ~330 Broadlink climate codes: of those, only four share the kids' room
   remote's *8200/4200 µs, 244 pulses*.
4. **Confirm on the bits**, not just the timing. Long space = 1, short = 0.

The kids' room is the 15-byte **"56" family** (Aux/Wide/Hisense rebadges), fully
legible once decoded:

| Byte | Meaning |
|---|---|
| 0 | `0x56`, constant |
| 1 | `0x6C + (T − 16)` — target temperature, 16-32 °C |
| 4 | high nibble = mode (`1` heat, `2` cool, `3` dry, `4` auto, `5` fan only), low nibble = fan (`0` auto, `1` high, `2` low, `3` mid) |
| 5 | `0x02` swing on, `0xC0` power off |
| 14 | checksum = **sum of the nibbles** of bytes 0-13 |

That checksum is the free lunch: it verifies a capture end to end, so a frame that
adds up is a real frame and not a mis-read. The captured one was
`56 70 00 00 10 C0 … 1F` — heat, fan auto, 20 °C, and `0xC0` says it was the
**off** press. Worth expecting: on these remotes power is a toggle, so pressing it
twice hands you the off frame.

> Two Philcos in this house, two unrelated OEMs. Brand tells you nothing here — the
> licensee changes with the model and the year.

**No swing on Midea codes.** None of SmartIR's Broadlink Midea codes encode a
`swingModes` table, so the living-room AC has no swing control in HA regardless of
`device_code`. If swing is ever needed, the only path is learning that one IR
command off the physical remote (`remote.learn_command`) and wiring it separately.

**Gotcha — `fan_mode`/`swing_mode` restore-state `KeyError`.** SmartIR restores
the entity's last `fan_mode`/`swing_mode` on boot and immediately looks them up
in `commands[mode][fan][swing][temp]`. If you **change `device_code`** to one
whose code JSON names those levels differently (e.g. Philco `Auto`/`Stop` vs
Mitsubishi `auto`/`auto`), the restored value isn't a key → `KeyError` → the
command is never built and **nothing is sent to the Broadlink** (the blaster LED
doesn't even blink). Two fixes:

- **Easiest:** give the entity a **new `unique_id`** (and name). A fresh entity
  has no restored state and boots with the new code's valid defaults. Both ACs
  were renamed this way when their code changed (`aire_dormitorio` replaced
  `aire_acondicionado_dormitorio`; `aire_living` replaced `aire_acondicionado_salon`).
- **Alternative:** clear the entity from `/config/.storage/core.restore_state`
  **with HA stopped** — a graceful shutdown rewrites that file from memory, so
  editing it while HA runs (or a rolling restart) just gets clobbered. Note
  ArgoCD `selfHeal` reverts a manual `kubectl scale --replicas=0`, so this path
  is fiddly; prefer the new-`unique_id` approach.

**Gotcha — SmartIR's `5140` has bad captures.** 35 of its 1344 frames are wrong:
8 have no leader, so the unit ignores them (**cool 25 °C at fan and swing `auto`**,
the one the scripts send, is one of them), and 27 carry the setpoint or the fan
shifted by one (heat `level2`/`auto` 22-30 °C, cool `level1`/`swing` 17-24 °C,
...). The other 1309 decode to exactly the Mitsubishi112 layout in the
[display table](#display-off-at-night), so the `smartir-codes` init container runs
[`smartir/5140.py`](../charts/home-assistant/smartir/5140.py) before HA starts and
rewrites every heat/cool/dry entry of
`custom_components/smartir/codes/climate/5140.json` from that layout, with the
timing of `dormitorio_led` (the file's own keys and `off` stay). A SmartIR update
from HACS brings the upstream table back, and an in-place HA restart doesn't
re-run the init container, so after an update restart the **pod**. To check a
table, decode each Broadlink packet (units of ~32.8 µs: leader 114/56, mark 15,
space 41 = 1, 13 = 0, LSB first) and compare it with its key.

> On a fresh `/config` PVC the `climate:` blocks come back **from git** (the
> [`packages/climate.yaml`](../charts/home-assistant/packages/climate.yaml) package).
> You only re-pair the Broadlinks in the UI (so the `remote.*` entities exist, with
> the entity ids `controller_data` expects); SmartIR re-downloads the code JSONs
> automatically.

**Quick-access scenes.** The same package ships several `script:`s for one-tap
presets — they show up as `script.*` entities (buttons on the HA app / dashboard
cards) and, because `script` is in `googleAssistant.exposedDomains`, as scenes in
Google Home:

Setpoints throughout: heat is **21 °C** in the living areas and the kids' room
and **20 °C** in Fede's bedroom (a degree cooler for sleeping), cool is
**25 °C** and dry **24 °C** everywhere. They live in one place, `script.aires_prender` (`aires`, optional
`modo`: heat, cool or dry; the seasonal mode by default; `frio`, a cool setpoint
for the whole call), which sends each unit its own `climate.set_temperature`; every script and automation that turns units on at
"their" temperature calls it. `script.aires_piezas_dormir` puts the bedrooms on
it at the slowest fan, for `aires_modo_dormir` and `aires_solo_dormitorio_toggle`;
that is the one place cool is not 25: Fede's bedroom gets **22 °C** (the kids' unit
keeps 25).
Both are hidden in the entity registry so Google Home doesn't list them as
scenes. `group.aires` holds the four units for actions and templates (triggers
still list them, since a trigger takes no template).

Every "on" side picks heat or cool from `sensor.aires_modo_estacional`; nothing
here forces a season. To force one, use a unit's thermostat card on the
dashboard's *Detalle* view.

**The kids' unit follows Fede's bedroom while they're home.** While
[`binary_sensor.chicos_en_casa`](#kids-calendar) isn't `off` (so a broken
calendar still starts it), every script that turns the bedroom on turns the
kids' unit on too, and the whole-house ones include it. While it is `off`
someone else may be using the room, so no script turns that unit on and a
toggle counts only the units left. **Turning off is not gated:** every off a
button sends includes the kids' unit whether they're home or not, so a tap is
sure to switch it off. The [automations](#automatic-schedule-migrated-from-google-home)
are stricter: they touch it only while the sensor is `on`, off included,
except the scheduled shutdown below, which turns all four off.

- `aires_todos_apagar` — all four **off**, whatever state they're in. Not a
  toggle: it sits next to the toggle below on the dashboard, and it's the one for
  an off-only home-screen widget.
- `aires_toggle_estacional` — one-button toggle for the whole house. Only turns
  **off** when **all** ACs are on (three of them while the kids are out); in any other state (mixed, or all off) it
  turns all on in the seasonal mode. So a mixed state is first driven to "all on"
  and only the next tap turns everything off. This is the dashboard's main button
  and the one to put on a home-screen widget / iOS Shortcut.
- `aires_todos_seco` — every unit to **dry** (dehumidify) at 24 °C, the kids'
  only while they're home (out, it isn't touched at all). Not a toggle: the
  whole-house toggle above turns them off, since dry counts as on.
- `aires_cocina_living_toggle` — the seasonal toggle scoped to the **day zone**
  (kitchen + living, no bedrooms): off only when **both** are on, otherwise both
  to heat 21 °C / cool 25 °C.
- `aires_zona_noche_toggle` — the night mirror: the **bedrooms** together,
  heat 20 °C in Fede's and 21 °C in the kids', cool 25 °C in both. With the kids
  out it turns Fede's bedroom alone on, and its off side still sends both.
- `aires_reenviar` — re-blasts what HA believes each unit holds, `off`
  included, and changes nothing HA shows. It exists for a unit that missed an IR
  frame. SmartIR builds every frame from the entity's whole state (mode, fan,
  swing, setpoint), so a `set_temperature` with the current mode and setpoint
  resends all of it. Its optional `aires` field narrows it to some units.

**A Broadlink that doesn't answer loses the frame silently.** SmartIR sets the
climate's new state before the blaster has taken the frame, so when
`remote.send_command` times out ("Network timeout: No response received within
5s", an ERROR) or the remote is unavailable ("Referenced entities remote.x are
missing or not currently available", a WARNING), HA shows the unit off while
it's still on. The kitchen blaster (`192.168.0.32`) does it most: it dropped off
the network on its own on 2026-12-01 (15:11-15:24) and its polls fail every few
days, which is what left the kitchen AC on after an "Apagar todos". With
`system_log: fire_event: true` (climate.yaml) every logged line is a
`system_log_event`, and `aires_reenviar_si_fallo` reads it: when the line names
one of the four remotes and that unit took a command in the last 30 s (the
living-room and bedroom blasters also drive the TVs), it waits up to 30 min for
the blaster, runs `aires_reenviar` for that unit, and repeats, five times at
most, until a resend draws no new line naming the remote within 10 s. It pushes
the outcome either way. `max_exceeded: silent` is load-bearing: a `single`
automation triggered while running logs a WARNING, which would be another
`system_log_event`.

- `aires_modo_dormir` — bedrooms at the seasonal setpoint (cool 22 °C in Fede's) on the slowest fan each
  unit declares (`level1` on the 5140, `low` on the 3340), the rest off (the
  kids' unit too while they're out). The fan frame is sent a second after
  the temperature frame so the two IR blasts don't step on each other.
- `aires_solo_dormitorio_toggle` — Fede's bedroom, plus the kids' while they're
  home (then it does what sleep mode does, as a toggle). Off only when those are
  all on and kitchen and living are off (in any mode); otherwise they go to the
  seasonal setpoint on the slowest fan and the rest get an off frame, sent even
  to units HA already has off so one started from its remote is caught too.
- `aires_subir_grado` / `aires_bajar_grado` — ±1 °C on every unit that is **on**,
  each clamped to its own limits (they differ: 17-30 on the 1382, 16-31 on the
  5140, 16-32 on the 3340). Units that are off stay off, and so does the kids'
  setpoint while they're out. They are one `repeat`
  over the four entities, guarded with `if` and not a `condition` step — inside a
  repeat a failed condition aborts the whole script instead of skipping the item.

`sensor.aires_modo_estacional` is a trigger-based template sensor in the same
package that resolves to `heat` or `cool`, with memory: below **22 °C** outside
*and* in the living room it is `heat`, at **26 °C** or more outside `cool`, and
otherwise it is `cool` when the hottest hour of the next 12 (`weather.get_forecasts`,
hourly) reaches **28 °C**, otherwise it keeps what it was (`this.state`). It re-evaluates every 15 minutes,
on HA start and when the outdoor reading changes, and falls back to the
living-room thermometer (with no forecast) when the weather sensor is down.
The memory is the point: the instant reading alone flipped to `heat` at 04:09
after a warm night (25.7 °C), and a "prender todo" at 07:50 heated at 25.3 °C
with 35 °C forecast for that afternoon. The living-room check keeps a warm house
on `cool` through a mild night: 21.9 °C outside at 23:00, with the house at 23 °C,
would otherwise flip it, and *Modo dormir* would heat the bedroom.

**Scheduled shutdown.** "Turn everything off in N hours" and "turn everything off
at HH:MM" are the same mechanism: a single `timer.aires_apagado`, which
`aires_apagar_en_horas` starts with a duration and `aires_apagar_a_las` starts with
the seconds left until the time picked in `input_datetime.aires_apagar_hora`
(time-only, so its `timestamp` attribute is seconds since midnight; a target
already past today rolls to tomorrow). One countdown to read, one thing to cancel,
and re-scheduling replaces rather than stacks.

`aires_apagado_programado` fires on the **`timer.finished` event**, not on a state
change to `idle` — a cancel also lands on `idle`, so a state trigger would turn the
house off precisely when you said not to. That is why `aires_cancelar_apagado` is
enough to unschedule. `restore: true` keeps a running countdown across an HA
restart.

Turn-on presets fix mode+temperature in a single `climate.set_temperature` call
(passing `hvac_mode`): IR sends the whole state frame each time, so one blast
lands the unit in the target state — re-blasting a unit that's already on
re-asserts mode+temperature instead of toggling it, which is why the "on" side
targets every AC in the group rather than only the ones HA believes are off.

To add a button to the phone, drop an `entities`/`button` card pointing at the
`script.*` entity, or add it to the Google Home app once linked. For a
home-screen **widget**: on Android the HA companion app ships an *Entity/Script*
widget — add it, pick the `script.*` entity, and one tap runs it; on iOS use
Shortcuts (*Home Assistant → Run Script*) and add the shortcut to the home
screen or Lock Screen.

### The "Aires" dashboard

A storage-mode dashboard **"Aires"** (`url_path: aires-panel`, in the sidebar)
fronts all of the above, built from stock cards — no custom resource, unlike the
[TV remote pad](#ir-remote-dashboard-universal-remote-card):

- **Rápido** — four sections, each opening with a `markdown` card that says what
  its buttons do. The idempotent toggle rule is the thing that needs explaining —
  a button that turns everything *on* until the group is complete, and only then
  turns it off, is not guessable from a label — so those cards are **templated**
  and state the outcome of the next tap against the live group state ("hay 2 de 4
  prendidos, así que el próximo toque prende los que faltan"). The sections are:
  the house right now (a rendered on/off summary plus a tile per unit), all four
  ACs (seasonal toggle, *Apagar todos*, ±1 °C, and *Re-enviar*, which re-blasts the current
  state at a unit that missed the IR), the scheduled shutdown (three preset
  delays, a time picker, the live countdown and a cancel) and half the house (day
  zone, bedrooms, sleep mode). Every button is a `perform-action` tap on a
  `script.*`, so the dashboard holds no logic of its own: it is a view over the
  package.
- **Detalle** — opens with the caveat that matters most here: the state shown is
  the last thing HA *sent*, not what the unit holds, because IR is one-way. Then a
  `thermostat` card per room with the `climate-hvac-modes` and `climate-fan-modes`
  features (the bedroom also gets `climate-swing-modes`, the only unit whose code
  JSON declares a swing table), the ATC thermometer tiles where a room has one,
  and 24 h history of the four units and the three temperatures.

The seasonal buttons (*Prender o apagar todo*, *Día*, *Piezas*, *Modo dormir*)
cannot carry a setpoint in a static label, so the card above each one names the
mode and setpoint the next tap would pick.

Its config is [`dashboards/aires.yaml`](../charts/home-assistant/dashboards/aires.yaml)
in git — see [Versioned dashboards](#versioned-dashboards). Edits go through a PR,
not the UI.

Every card carries an explicit `grid_options.columns`. Leaving one at the default
is what breaks the layout: a `tile` defaults to **half a row**, so the cards after
it wrap into a staircase instead of lining up. The views also set
`dense_section_placement: true`, without which every section in a row stretches to
the tallest one and short sections leave a hole.

### Automatic schedule (migrated from Google Home)

Three of the package's `automation:`s are migrated from the Google Home
app (same times, thresholds and guards, plus the days-off rule below; the Google
Home exports were in `google-home/`, removed once migrated):

- `aires_calor_manana` — kitchen + living to **heat 21 °C** at 08:00 on
  weekdays / 09:00 on weekends, if someone's home and the living room is ≤ 17 °C.
- `aires_apagar_templado` — kitchen + living + bedroom (+ kids) **off** once it hits 19 °C outside, but
  only while the living AC is in `heat`. Checking the mode instead of a date
  range is what keeps it from firing in summer. On days off the bedroom (+ kids)
  stays on.
- `aires_frio_dia_caluroso` — kitchen + living + bedroom (+ kids) to **cool 25 °C** when
  it's over 30 °C outside and over 25 °C in the living room, if someone's home.
  Only units that are off: one already on keeps its mode and setpoint, and with none
  off it does nothing.

**"+ kids" means while [`binary_sensor.chicos_en_casa`](#kids-calendar) is
`on`.** Every automation that switches Fede's bedroom, on or off, switches the
kids' unit with it while they're home. Otherwise no automation touches that
unit, so whoever uses the room drives it by hand and nothing overrides them; an
unavailable calendar counts as out here. The exception is
`aires_apagado_programado`: a shutdown set by hand turns all four off. Their
coming home or leaving switches nothing by itself.

**Days off leave the bedrooms on.** On weekends and national holidays the
weather turn-offs, `aires_apagar_templado` and `aires_apagar_frio_afuera_fresco`,
drop Fede's bedroom and the kids' unit from their list, so a sleep-in isn't cut
at 09:00. The house emptying (`aires_se_van`) and a scheduled shutdown still turn
them off.

The calendar is HA's `workday` integration, which is config-flow only, so it
lives in `/config/.storage` and git can't create it: Settings > Devices &
services > Add > Workday, country **Argentina**, no province, the defaults
(Mon-Fri, excluding Sat, Sun and holidays). That yields
`binary_sensor.workday_sensor_ar`, `on` on working days; it knows each year's
moved holidays and *puentes*. The packages test `not is_state(…, 'on')`, so a
missing or unavailable sensor counts as a day off and turns nothing off.

### Cool off when it's cooler outside

`aires_apagar_frio_afuera_fresco` has no Google Home original. It turns off the
units that are in `cool` once the outdoor temperature is at or below the indoor
one, in two zones: kitchen + living read the living thermometer, bedroom (+ kids)
read the bedroom one (the kids' room and the kitchen have none of their own).

- **Crossing trigger, one per zone.** A template trigger per thermometer fires on
  the false → true transition of `exterior ≤ interior`, so switching a unit back
  on by hand is left alone until the next crossing. `mode: queued` because one
  update of the outdoor sensor can fire both zones at once.
- **Night window 23:00–09:00.** Nothing fires inside it, and a crossing there is
  not seen again, so a 09:00 trigger checks both zones.
- **Days off: kitchen + living only.** The bedroom zone has no units on Saturdays
  , Sundays and holidays ([above](#automatic-schedule-migrated-from-google-home)).
- **A dead thermometer turns nothing off**, and neither does a missing outdoor
  reading.
- **While a unit cools, "indoor" is roughly its setpoint**, so in practice the
  rule reads "outside dropped below ~25 °C". And the outdoor value is the `met`
  forecast for the town, refreshed once an hour — not a measurement at the house.

### Turn on when Fede gets home

`aires_llegada` turns units on when [`binary_sensor.fede_en_casa`](#presence)
goes `off` → `on`, i.e. his phone reappears on Pi-hole after 30 min gone (45
overnight or on low battery). It
uses the same zones as above: kitchen + living read the living thermometer, the
bedroom reads its own, and the kids' room joins the bedroom's zone while
[`binary_sensor.chicos_en_casa`](#kids-calendar) is `on`. The kids' calendar is
only a condition here: their coming home never starts a unit.

- **Only out of 19-25 °C.** Below 19 °C a zone goes to **heat** (21 °C, 20 °C in
  Fede's bedroom), above 25 °C to **cool 25 °C**: the usual setpoints, through
  `script.aires_prender` with `mantener`. A zone inside
  the range, or with a dead thermometer, is left alone.
- **It never turns anything off**, and it doesn't touch a unit outside the
  zones it acts on.
- **Every unit of an acting zone gets the command**, whatever HA thinks its
  state is: IR is one-way, so a unit switched off by remote still reads as on.
  A unit HA already has in that mode keeps its setpoint, so the re-send doesn't
  overwrite a choice made from HA or Google.
- **From 01:00 to 07:00, only the bedroom.** Kitchen, living and the kids'
  unit stay out of an arrival in the small hours, so one comes home to a warm
  (or cool) bedroom and nothing else runs all night. A phone switched off
  overnight and back on in the morning is a false arrival, and Fede is home
  for it.

### Turn off when the house empties

`aires_se_van` turns **kitchen, living and bedroom off** when
[`binary_sensor.casa_ocupada`](#presence) goes `on` → `off` (neither Fede's nor
Irupé's phone on Pi-hole) and [`binary_sensor.chicos_en_casa`](#kids-calendar)
reads `off`. So it never cuts the ACs while Irupé minds the house, and it
catches what she leaves on. The kids' unit is never in it: it only fires with
them out, when that room may be someone else's. The kids leaving
changes nothing, and an unavailable sensor turns nothing off. The off frame goes
to all three whatever HA assumes; the push lists only the units HA had on.

### Front door open

The front door opens onto the kitchen. `aires_puerta_abierta` turns the
**kitchen and living units off once the door has been open 5 min** with
either of them on, whichever came first, and pushes it. Turning one back on
with the door still open gets it switched off again 5 min later.

They come back through `script.aires_volver_al_cerrar` **as soon as the door
closes**, as they were (mode and setpoint), only units still off. One thing
holds a unit back: **cool while it's as cool or cooler outside**
(`sensor.temperatura_exterior`) than in the living, the same comparison
`aires_apagar_frio_afuera_fresco` turns cool off with. Heat, dry and fan always
come back, at any hour, home or not; without both readings cool does too.
It gives up after 4 h; an HA restart in between loses it.

The schedules wait for the door too: `aires_calor_manana` and
`aires_frio_dia_caluroso` call `aires_prender` with `al_cerrar`, which hands
kitchen and living to the same script while the door is open (their usual
setpoint, same rule at the close) and turns the rest on now. Buttons and the
arrival don't wait.

The door is `binary_sensor.puerta_principal`, the lock's cloud sensor made to
hold its state through the cloud's flaps ([Front door lock](#front-door-lock)).

### Display off at night

`aires_display_noche` darkens the display of every unit HA assumes is on
at 23:00, so it doesn't light the room at night. Both automations call
`script.aires_display_apagar`, which holds the frames (SmartIR has no display
command) and sends them with `remote.send_command` (`b64:`) to the units in its
`aires` field, or to every unit that is on. On every unit the display is a
**toggle**: a display already dark at 23:00 lights up, and any later command
from HA lights it again (confirmed on the bedroom unit). Because the script is in
the `script` domain it also shows up in Google Home as a scene.

Since a command lights it again, `aires_display_reapagar` darkens it once more
from **23:00 to 08:00**: when HA turns a unit on or changes its mode, setpoint,
fan or swing, that unit's display goes dark **30 s after the last change**. Each
change starts a run that waits (`wait_template`, 30 s timeout) for the unit to
leave the state that fired it; if it does, that run ends and the newer one
takes over, so a burst of taps sends one toggle. Only changes HA makes count: a new
thermometer reading (`current_temperature`) doesn't, a physical remote goes
unseen, and a unit coming back from `unavailable` after a restart sent no IR, so
it doesn't count either. 08:00 is when the morning heat starts the units.

- **Living and kitchen (`1382`)** speak **Coolix**, whose LED command is the
  constant `B5 F5 A5` (each byte followed by its complement, the frame sent
  twice). The packet in the package is built on the `1382` code's own timings
  and decodes back to `B5 4A F5 0A A5 5A` ×2.
- **Bedroom (`5140`, Mitsubishi112)** has no separate command. Learned off the
  remote, the display button sends a short frame (byte 3 `0x02`, which does
  nothing on its own) and then the **full state frame** with `0x40` added to
  byte 5 and `0x80` to byte 12. So `dormitorio_led` rebuilds that state frame
  from what HA assumes, LSB first, and encodes the Broadlink packet in Jinja:

  | Byte | Meaning |
  |---|---|
  | 0-4 | `23 CB 26 01 00` |
  | 5 | `0x24` on, `+0x40` display toggle |
  | 6 | mode: `1` heat, `2` dry, `3` cool |
  | 7 | `31 − T`; always `7` in dry |
  | 8 | swing × 8 + fan (fan `auto` 0, `level1` 2, `level2` 3, `level3` 5; swing `auto` 0, `top` 1 … `bottom` 5, `swing` 7) |
  | 12 | `0x80` display toggle |
  | 13 | sum of bytes 0-12 |

  The layout matches every clean frame of SmartIR's `5140`, which is rebuilt from
  it at pod start (see *SmartIR's `5140` has bad captures* under
  [Reading the protocol off the remote](#reading-the-protocol-off-the-remote)).
- **Kids' room (`3340`)** is not in it until its remote's display button is
  learned ([above](#reading-the-protocol-off-the-remote)) and added to the
  `displays` list with its blaster.

### Push notifications

Every AC automation (the six above, not the display ones, plus
`aires_apagado_programado`) ends with a
push to Fede's phone through `script.avisar_celu` (see [Notifications](#notifications)),
the same as the washer's cycle-done alert, on an Android channel called `Aires`,
so its sound and priority are set per channel on the phone. The push is always the
last step: a failed notify never keeps a unit from switching.

Manual changes get their own push too, at home or away:
`aires_avisar_afuera` reports a stray tap on the home-screen widget as well as a
deliberate one. It watches the four `climate.*` states (on/off and mode, not
setpoint) and fires only when the change carries Fede's `user_id`. That filter
works because a script run shares its context with the state changes it causes, so a
widget tap, a dashboard button, a thermostat card and a Google Home scene all
carry the user who started them. Automations never carry a user, so their own
pushes are not doubled. It runs in `restart` mode behind a 5 s delay, so a button
that switches four units sends one push with the end state of all of them.
Every AC push carries `tag: aires` (one shared `&aires_push` anchor), so each one
replaces the previous push instead of stacking: the last notification is the current state.

Notes that matter when editing them:

- **"Someone home"** in the schedules is [`binary_sensor.casa_ocupada`](#presence)
  `on` (Fede or Irupé), which stands in for Google's
  `home.state.HomePresence: HOME`; arrival is Fede's alone. `zone.home` and the
  `person`s' GPS are not used.
- **The living-room temperature is `sensor.atc_29a8_temperatura`**, the BTHome
  thermometer (renamed "Living" in the registry) — not the AC entity. Google's
  `Living - Salón` device is that thermometer.
- **No `homeassistant.start` catch-up**, unlike
  [`luces_afuera.yaml`](../charts/home-assistant/packages/luces_afuera.yaml).
  Deliberate: losing one AC cycle to a restart beats having a deploy start the
  units by itself.
- **IR is one-way**, so `aires_apagar_templado`'s condition on
  `climate.aire_living` reads the state HA *assumes*, not the unit's. Someone
  using the physical remote desyncs it — same caveat as the toggle scripts.
- Google's ≥/> comparisons don't all map onto `numeric_state`, whose `above`/
  `below` are strict. Where the boundary matters (`≥ 19 °C` outside, `≤ 17 °C`
  inside) the check is a template instead — the reasons are in the comments.

## Grafana insights (`prometheus.yaml`)

[`packages/prometheus.yaml`](../charts/home-assistant/packages/prometheus.yaml)
turns on HA's `prometheus` integration (token required). VictoriaMetrics scrapes
it, and the Grafana dashboard *Home Assistant — Estadísticas*
(`grafana.agu.com.ar/d/home-assistant`, in Spanish) shows automation runs, gas
use, AC, light and computer hours, and presence. How the scrape and token work
and how to read the metrics: [monitoring.md](monitoring.md#home-assistant-metrics).

## Computers

[`packages/computadoras.yaml`](../charts/home-assistant/packages/computadoras.yaml)
has one `binary_sensor.<pc>_prendida` per computer: PC Fede, PC Noah, PC Juli and
the Think. Each is `on` while that computer has queried Pi-hole in the last
5 min. Measured over 3 days: on, each one queries at least every 100 s; off, it
doesn't query at all. A REST sensor per computer asks Pi-hole for its last query
**by client name** (`pc-noah.lan`…), not by IP. The Think randomizes its Wi-Fi
MAC, so it misses its `.71` reservation and comes back on a new pool IP every
few days, while its DHCP hostname `think` stays put. `unavailable` until the
first poll and while Pi-hole is down.

PC Fede drives the office table lamp ([below](#office-table-lamp-while-pc-fede-is-on));
all four feed the hours in Grafana.

**Kids' PCs left on.** `computadoras_chicos_prendidas` sends a Telegram message
when the kids leave for their mother's with PC Noah or PC Juli still on. Leaving
is [`binary_sensor.chicos_en_casa`](#kids-calendar) going `on` → `off` while
`binary_sensor.chicos_noche` is `off`: the 15:00 (13:50 in the school year)
after the last marked night of a block. During the school year the 13:50 inside a
block has the kids back at 18:00, so it sends nothing.
It checks 10 min after they leave, which covers the sensors' 5 min lag, so a PC
shut down on the way out isn't reported. A PC that reads `unavailable` (Pi-hole
down) counts as off.

## Notifications

[`packages/avisos.yaml`](../charts/home-assistant/packages/avisos.yaml) is the
one place that names where notifications go:

- `script.avisar_telegram` (`mensaje`): the alerts (gas, sensor health, the
  [kids' PCs left on](#computers)), through
  `notify.afuera_telegram_gateway_fede_a`. That entity id is assembled by
  Telegram (bot name + chat name); if the bot is re-created, check it in HA and
  change it here.
- `script.avisar_celu` (`titulo`, `mensaje`, `extras` = the companion app's
  `data`: channel, icon, tag…): the pushes to Fede's phone (ACs, washer-dryer),
  through `notify.mobile_app_motorola_edge_70`. If the app is re-registered the
  service name changes: change it here.

Both run in `parallel` mode, so two alerts at once don't drop one. The caller
renders the message, so it can use the automation's own variables.

## Lamp curves (`custom_templates/curva.jinja`)

The bathroom and wall-switch lamps each follow a curve over the day:
brightness (and the bathroom's white) in straight lines between points in time. The shared
part is [`custom_templates/curva.jinja`](../charts/home-assistant/custom_templates/curva.jinja),
which the chart mounts read-only at `/config/custom_templates`. It has three
macros: `minutos` (minutes since noon), `sol` (a `sun.sun` time in those minutes)
and `curva` (the value now). Each package imports them with
`{% from 'curva.jinja' import curva, sol %}` and keeps only its own points.

Two more set how bright each lamp gets in the evening: `techo(e)` is a lamp's
top (80 % for the living room, 100 % for the rest), and `nivel(e, brillo)`
squeezes a level on the lamps' 100 % to 10 % line under that top (100 → 80,
55 → 45, 10 → 10 for the living room). The [evening lamps](#evening-lamps), the
[wall-switch lamps](#wall-switch-lamps) and the
[presence simulation](#presence-simulation) read them, so the 80 lives in one
place.
Macros return text, so pipe the result through `| int` or `| float`. The file
shares a ConfigMap template with the packages, so changing it rolls HA as well.

## Sensor health alerts (`salud.yaml`)

[`packages/salud.yaml`](../charts/home-assistant/packages/salud.yaml) is
notification-only — it drives no device. It exists because the AC and gas
automations trigger on **battery-powered BLE sensors reached through the ESPHome
Bluetooth proxy**, and when one of those dies the automation reading it doesn't
error: it just stops firing. Without an alert, "the ACs stopped turning on in the
morning" surfaces weeks later and looks like a broken automation.

| Automation | Fires when |
| --- | --- |
| `salud_termometro_living_sin_datos` | living thermometer unavailable 2 h (kills the AC automations that read it) |
| `salud_termometro_dormitorio_sin_datos` | bedroom thermometer unavailable 2 h |
| `salud_termometros_pila_baja` | either CR2032 under 2.5 V for 2 h (healthy is ~2.95 V) |
| `salud_proxy_bluetooth_caido` | kitchen BLE proxy unavailable 2 h — takes out both thermometers **and** the gas sensor at once |
| `salud_backup_atrasado` | checked daily at 10:00; last successful HA backup older than 48 h |

All of them notify through the same Telegram entity as `gas.yaml`, with the same
caveat: the `entity_id` is assembled by Telegram (bot name + chat name) and can't
be pinned from git.

The BLE-proxy alert triggers on `sensor.gas_tubo_wifi`, the kitchen proxy's WiFi
signal sensor: it reports every 60 s, so ESPHome marking it `unavailable` is a
real heartbeat. **Do not use a proxy's `update.*` firmware entity as the liveness
signal** — the bedroom 4a0670's flaps in a ~3-min-down / ~5-min-up cycle (1034
transitions and 62 % of the time `unavailable` over a 10-day sample), so every
threshold either alerts on a blink or misses a real outage.

Only the kitchen proxy is watched. Losing the bedroom proxy does NOT leave the
sensors dark, but it does degrade the bedroom thermometer: the kitchen proxy hears
it only at the edge of its range, so it flaps `unavailable` for a few minutes
every 30-80 min (seen 2026-09-21/22 and 09-24 with 4a0670 off the network). Those
gaps are too short for the 2 h per-sensor alert, so a flapping bedroom
thermometer is the symptom that the bedroom proxy is down — power-cycle it.

## LG webOS TVs — Wake on LAN turn-on

Two LG webOS TVs are added via the `webostv` integration (`media_player.sala_de_estar`,
`media_player.dormitorio`). The integration controls a TV that's already on and can
turn it **off**, but **turning it on is not built in** — this HA version's `webostv`
exposes a *turn-on trigger* (`webostv.turn_on`) and leaves the actual wake to you.
So `media_player.turn_on` only works once you wire an automation that sends a
**Wake-on-LAN** magic packet. Until such an automation exists the media_player
doesn't even advertise the `TURN_ON` feature.

Two pieces make it work (both versioned in git in
[`packages/tv.yaml`](../charts/home-assistant/packages/tv.yaml), see
[Versioned config](#versioned-config-ha-packages)):

1. **`wake_on_lan:`** — registers the `wake_on_lan.send_magic_packet` service.
2. **Two automations**, one per TV, triggered by `webostv.turn_on` and calling
   `send_magic_packet` with the TV's MAC:

   ```yaml
   - id: tv_sala_wake_on_lan
     alias: TV Sala - Wake on LAN
     trigger:
       - platform: webostv.turn_on
         entity_id: media_player.sala_de_estar
     action:
       - action: wake_on_lan.send_magic_packet
         data:
           mac: "4c:ba:d7:11:bb:12"
     mode: single
   # ...and tv_dormitorio_wake_on_lan → media_player.dormitorio, mac 44:cb:8b:e4:44:c8
   ```

**On the TV itself (mandatory):** LG TVs kill the NIC on power-off unless network
standby is enabled, so no magic packet can reach them. Enable *General → Devices
→ "Mobile TV On" / "Turn on via Wi-Fi" + "Turn on via Ethernet"* (and Quick Start+).
Wired Ethernet is far more reliable for WoL than Wi-Fi.

**Static IPs (Pi-hole DHCP).** WoL targets the MAC so it survives IP changes, but
the `webostv` connection addresses the TV by **IP** — and a DHCP renewal had already
moved the bedroom TV off its configured `.10`. Both TVs are now pinned in
[`charts/pihole` `dhcp.reservations`](../charts/pihole/values.yaml) so their IPs
(and the `webostv` config-entry host) stay put:

| TV | IP | MAC |
|---|---|---|
| Sala de estar | `192.168.0.50` | `4c:ba:d7:11:bb:12` |
| Dormitorio | `192.168.0.51` | `44:cb:8b:e4:44:c8` |

> The `wake_on_lan:` activation and the two WoL automations are **versioned in git**
> ([`packages/tv.yaml`](../charts/home-assistant/packages/tv.yaml), see
> [Versioned config](#versioned-config-ha-packages)) — a fresh PVC restores them
> automatically. Only the `webostv` **config entries** stay on the PVC (re-pair the
> TVs on a fresh PVC); the DHCP reservations are in `charts/pihole`.

## LG webOS TVs — unified webOS + IR entity

On top of the `webostv` (IP) integration, each TV also has an **IR** path through
the room's **Broadlink RM4 mini** (the same blasters the ACs use), and the two are
merged into **one** `media_player` per room. Google Home / the dashboard see only
that single unified entity. The `media_player:` (IR + universal) and the fallback
`script:`s are **versioned in git** ([`packages/tv.yaml`](../charts/home-assistant/packages/tv.yaml),
see [Versioned config](#versioned-config-ha-packages)); the `webostv` config entries
and the entity **hides** stay on the PVC. Treat this as the recovery runbook.

**Why IR at all.** `webostv` needs the TV reachable by IP; when a TV is off (LG
kills the NIC unless network standby holds) or the network is down, IP control and
even WoL can fail. The IR blaster is a hardware fallback that always reaches the TV,
and gives full manual control (volume, sources, nav, apps) when IP is unavailable.

**The three layers per TV** (all in `/config/configuration.yaml` + `scripts.yaml`):

1. **IR entity — SmartIR `media_player`, LG `device_code: 1042`.** Same pattern as
   the ACs (SmartIR + Broadlink), just the `media_player` platform. `1042` is the LG
   webOS profile (43UM7510 / OLED B8/B9). Its `on` and `off` are the **same
   power toggle** (identical codes in `1042.json`), so an IR power command is only
   safe once the TV's state is known. It also has volume/mute/channels
   and a full `sources` map (Input, Home, Back, Netflix, Prime, Settings, OK, arrows,
   Play/Pause, Info, digits). `controller_data` is the room's Broadlink:

   ```yaml
   media_player:
     - platform: smartir
       name: "TV Sala IR"
       unique_id: tv_sala_ir
       device_code: 1042
       controller_data: remote.control_living
     - platform: smartir
       name: "TV Dormitorio IR"
       unique_id: tv_dormitorio_ir
       device_code: 1042
       controller_data: remote.control_dormitorio
   ```

   SmartIR auto-downloads `codes/media_player/1042.json` on first use (needs egress).
   If `1042` ever mismatches a set, the other LG codes are `1040/1041/1043` — compare
   IR waveforms like the ACs (see the AC section).

2. **Unified entity — `universal` `media_player`** (`media_player.tv_sala`,
   `media_player.tv_dormitorio`). State and rich control (apps, sources, real volume
   level) come from the **webOS child**; `turn_on`/`turn_off` are overridden to
   scripts that do WoL/webOS **first** and fall back to IR:

   ```yaml
     - platform: universal
       name: "TV Sala"
       unique_id: tv_sala
       device_class: tv
       children:
         - media_player.sala_de_estar
       commands:
         turn_on: { action: script.tv_sala_turn_on }
         turn_off: { action: script.tv_sala_turn_off }
       attributes:
         state: media_player.sala_de_estar
     # ...tv_dormitorio -> media_player.dormitorio, script.tv_dormitorio_turn_*
   ```

3. **Fallback scripts** (`packages/tv.yaml`, under `script:`). `turn_on` calls
   `media_player.turn_on` on the webOS entity (which fires the existing
   `webostv.turn_on` → WoL automation), then **waits up to 20 s for webOS to report
   the TV on**, and sends the IR power code only if it never does. The wait has to
   outlast a cold boot: an LG woken by WoL takes several seconds to reconnect, and
   the IR toggle sent in that gap turns it straight back off (what a fixed 4 s delay
   did). `turn_off` mirrors it (webOS off → wait for off → IR only if it never
   lands):

   The logic is written once, in `script.tv_encender` / `script.tv_apagar`
   (fields `webos` and `ir`, `parallel` so both TVs can run at once, hidden from
   Google). Each TV's `tv_<room>_turn_on/off` only calls them with its two
   entities, and stays `single` so a double tap can't send the IR toggle twice:

   ```yaml
   tv_sala_turn_on:
     sequence:
       - action: script.tv_encender
         data: { webos: media_player.sala_de_estar, ir: media_player.tv_sala_ir }
     mode: single
   ```

**One entity to Google.** `expose_by_default: true` would surface all three
media_players per room, so the `webostv` children and the `*_ir` entities are hidden
via `google_assistant.entity_config`, leaving only the unified `tv_sala`/`tv_dormitorio`.
This is now driven from **`.Values.googleAssistant.entityConfig`** (rendered into the
generated `google_assistant:` block by the init container), so it's in git:

```yaml
# values.yaml
googleAssistant:
  entityConfig:
    media_player.sala_de_estar: { expose: false }
    media_player.tv_sala_ir: { expose: false }
    media_player.dormitorio: { expose: false }
    media_player.tv_dormitorio_ir: { expose: false }
```

**One entity in the HA UI too.** `entity_config` only affects Google — the HA
auto-dashboards and entity pickers still list all six media_players. To leave a single
tile per TV, the four auxiliaries are marked **hidden** in the entity registry
(`hidden_by: user` on `sala_de_estar`, `dormitorio`, `tv_sala_ir`, `tv_dormitorio_ir`),
leaving only `tv_sala`/`tv_dormitorio` visible. Hidden entities still function fully —
the universal player reads its (hidden) webOS child and the remote pad drives the
(hidden) IR entity; they just drop out of listings. Normally you'd toggle this in the
UI (entity → settings → *Hidden*); off-PVC it's a `hidden_by` field in
`.storage/core.entity_registry`. **Editing that file directly requires HA to not
rewrite it on graceful shutdown** — either edit via the UI, or edit the file and
`kubectl delete pod --grace-period=0 --force` (a graceful stop flushes the in-memory
registry over your edit).

**Gotcha — `webostv` stalls HA when a TV is unreachable.** If an LG TV is off/off-net,
this HA/`aiowebostv` version blocks the event loop in `is_connected()` on update,
which shows up as `TimeoutError` spam and **failing liveness/readiness probes** (the
pod stays Running, doesn't crash-loop). It clears once the TV is reachable again. It's
independent of the IR/unified config above; the unified `turn_on` (WoL + IR fallback)
is precisely what recovers an off/off-net TV.

> Fresh-PVC recovery: the `media_player:` block (SmartIR IR + universal), the four
> `tv_*_turn_on/off` scripts, the WoL automations and `wake_on_lan:` all come back
> **from git** ([`packages/tv.yaml`](../charts/home-assistant/packages/tv.yaml)), and
> the `entity_config` hides from `values.yaml`. What you still redo by hand: re-pair
> the TVs (webOS config entries) and **re-hide** the four auxiliary entities
> (UI → entity → *Hidden*). The `1042.json` re-downloads itself.

### IR remote dashboard (universal-remote-card)

A dedicated **storage-mode dashboard** "TVs" (`url_path: tv-remotes`, in the sidebar)
renders a physical-remote-style pad per TV using the
[`universal-remote-card`](https://github.com/Nerwyn/android-tv-card) custom card.
Every button is a `custom_actions` entry calling the IR `media_player` (SmartIR) —
power via `turn_on`/`turn_off`, volume via `volume_up`/`down`/`volume_mute`, channels
via `media_next/previous_track`, and all nav/apps (Home, Back, OK, arrows, Netflix,
Prime, Settings, Input, Play/Pause) via `media_player.select_source` with the source
names from the `1042` code. So the pad drives the TV over **IR**, independent of the
network. The one exception is **YouTube**: the `1042` code has no such key, so that
button selects the `YouTube` source on the TV's webOS entity, which needs the TV on.

Both pads are one definition. The second card reuses the first one's `rows`,
`custom_actions` and `styles` through YAML anchors and sets only its own
`media_player_id`. The buttons name no target: when a `media_player.*` action has
none, the card points it at its `media_player_id`. Don't target
`{{ config.entity }}`: `entity` is the button's entity, which the card derives
from that same target first, so it renders empty and HA rejects the call
(*expected 'all' or 'none' at 'target.entity_id'*). In the card's templates
`config` is the **button's** config (so `config.media_player_id` is empty); the
card's own config is `config.card`, and YouTube maps
`config.card.media_player_id` to the webOS entity. A YAML merge (`<<:`) with an overriding key would also work, but HA's
loader warns about the duplicate key on every load.

The card is **not installed through the Marketplace** — it was added manually (equivalent
effect, but the Marketplace won't track it for updates):

- JS lives at `/config/www/universal-remote-card.min.js` (v4.11.3), served at
  `/local/universal-remote-card.min.js` and registered as a `module` resource in
  `.storage/lovelace_resources`.
- The dashboard config is [`dashboards/tvs.yaml`](../charts/home-assistant/dashboards/tvs.yaml)
  in git. The **resource** registration is not — that stays `.storage`.

Gotchas:
- After (re)registering the resource, **hard-refresh the browser** (Ctrl-Shift-R) or
  the card shows "Configuration error" / "Custom element doesn't exist" against the
  stale cached JS — it's not actually a config problem.
- Lovelace resources are read at startup in storage mode, so a new resource needs an
  HA restart to load.
- The circlepad renders in its own shadow DOM, so the card's `styles` can't restyle
  it (a `.circlepad` rule there matches nothing): its look goes in the pad's own
  `styles`. The card also hands the pad's config to its center button, so those
  rules land in both shadow roots. A `:host` rule there would give the center
  button the pad's size. The card appends `!important` to every user declaration,
  which is how they beat its built-in CSS (a 340px pad, black ring, and an OK
  button painted the same grey as its icon).
- **HA 2026.11 dropped `md-ripple`**, and v4.11.3 still renders one in every
  button (card 4.12.5 moved to `ha-ripple`). Undefined, it becomes an in-flow flex
  item at `height: 100%` and pushes each button's icon to the top. The 24px
  buttons don't show it because their icon fills them, but the pad's arrows land
  half a button up and to the left. The pad's `remote-button::part(ripple)
  { position: absolute }` takes it out of the flow. Upgrading the card fixes it
  too, but 4.12 reworked how actions with no target get autofilled, and every
  button here relies on that, so test the buttons after an upgrade.

> Fresh-PVC recovery: re-download the JS into `/config/www/` and re-add the
> resource, then restart and hard-refresh. The dashboard itself comes back from
> git. Or install "Universal Remote Card" from the Marketplace instead of the manual copy.

## Robot vacuum (Xiaomi S40 Pro)

The Xiaomi Robot Vacuum S40 Pro (`xiaomi.vacuum.ov71gl`) is driven over **local
miIO** by the **Xiaomi Miot** integration (`al-one/hass-xiaomi-miot`, from the
Marketplace), added as *host/token*: host `aspiradora.lan` (the Pi-hole
reservation at `.41`) plus the device token. No Xiaomi account is stored in Home
Assistant, and reading or commanding the robot needs no cloud. The alternatives
fall short: core `xiaomi_miio` doesn't support the model, and the official Xiaomi
Home integration goes through Xiaomi's cloud (its login also returns to
`homeassistant.local`, which doesn't resolve here).

The robot itself still talks to Xiaomi's **`us`** cloud (`us.ots.io.mi.com`; the
Argentine account lives there) for the Mi Home app, maps and firmware, so map and
room editing stay in the app.

The entities were renamed to `*.aspiradora_*` (`vacuum.aspiradora` is the
robot; the two brush pairs are `main_brush_*` and `side_brush_*`), and every one
but `vacuum.aspiradora` is hidden in the entity registry. Google Assistant
exposes every `switch` and `sensor` that isn't hidden, so Google Home would list
the ~20 setting switches; hidden, they leave the device page tidy and still work
on the **Aspiradora** dashboard (`dashboards/aspiradora.yaml`). The robot is
named "Aspiradora Robot" with the alias "Aspiradora", which Google takes as a
nickname.

[`packages/aspiradora.yaml`](../charts/home-assistant/packages/aspiradora.yaml)
adds:

- **Cleaning while nobody is home.** A whole-house clean 15 min after
  `binary_sensor.casa_ocupada` goes off, 08:00-21:00, at most once a day and
  only when somebody was home since the last whole-house clean
  (`input_boolean.aspiradora_pendiente`), so a long trip cleans once. The window
  is not cosmetic: both phones can read "away" overnight (see
  [Presence](#presence)). With the front door open it waits for the door to be
  shut 5 min, so the robot can't roll out. `input_boolean.aspiradora_automatica` turns it off; a
  paused presence simulation (somebody home that the phones don't show) holds
  it too. A clean counts as whole-house when the robot's sweep type reads 1
  (Global) 30 s in; a room clean reads 3 (Area) and touches neither the flag nor
  `input_datetime.aspiradora_ultima_completa`, so it never stands in for the
  day's clean. Cleans from the app count the same way.
- **Some rooms at midnight.** At 00:00, if somebody was home in the last 24 h
  (`sensor.casa_ocupada_24_h`, history_stats) and
  `input_boolean.aspiradora_noche` is on, `script.aspiradora_limpiar_ambientes`
  cleans the rooms ticked on the dashboard: one `input_boolean.aspiradora_noche_<room>`
  per room, whose NAME is the room's (today Cocina, Sala de estar, Baño). Rooms go by the
  **name** given in the Mi Home app (the map's `room_information`, refreshed by
  the integration every ~16 min); the robot's ids (3, 4…) change with a new map,
  and unnamed rooms all read `""`, so blanks never reach the lookup. The script
  calls MIoT action 2.16 with the ids as one plain string (`"3,6,7"`; a JSON list
  is accepted and ignored) and asks again, up to three times, if the robot is
  still idle on its base 3 min later. It's hidden in the entity registry so
  Google Home doesn't list it.
- **One Google Home scene per room**: `script.aspirar_cocina`, `_sala_de_estar`,
  `_dormitorio`, `_oficina`, `_bano` ("Ok Google, activá aspirar cocina"). They
  and the midnight toggles carry the room names, so a room renamed in the app
  needs both renamed.
- **Dashboard layout.** One section per column, each stacking several headings:
  the sections view lays sections out in rows, so short and tall sections side
  by side leave gaps under the short ones.
- **Mopping every N days.** The automatic whole-house clean presses
  `start_sweep_mop` when `binary_sensor.aspiradora_toca_trapear` is on
  (`input_number.aspiradora_trapear_cada` days since
  `input_datetime.aspiradora_ultimo_trapeado`, mop on, water in the base) and
  `start_only_sweep` otherwise, so the robot's own mode setting stays the user's.
  A whole-house clean in a mopping mode, from anywhere, stamps the date.
  Somebody coming home mid-clean doesn't stop it.
- **Nothing stops a clean.** Neither the living-room TV nor somebody coming
  home cuts a clean short, whoever started it. The TV only delays the midnight
  clean's start: it waits (until 03:00) for `media_player.tv_sala`, the
  webOS-backed entity rather than the assumed-state IR one, to go off.
- **A stopped robot goes home.** Stopped off its base for 30 s (MIoT status 1,
  Idle), whoever stopped it, it gets `vacuum.return_to_base`. Only status 1: a
  recharge mid-clean (3, BreakCharging) also maps to the vacuum's `idle` state,
  and sending it home then would end the clean. A pause is left alone.
- **Drying with the AC after mopping.** When a clean started by hand that mopped
  ends while the sun is up, `automation.aspiradora_secar` turns on in dry
  (`script.aires_prender`) the AC of each cleaned room that has one and is off
  (Cocina → `aire_cocina`, Sala de estar → `aire_living`, Dormitorio →
  `aire_dormitorio`; a whole-house clean, all three), and `timer.aspiradora_secado`
  (10 min, `restore: true`) turns off those still in dry. Automatic cleans never
  do: the empty-house and midnight automations turn on
  `input_boolean.aspiradora_en_automatico` as they start the robot. The robot
  never reports which room it's in (`vacuum_position` stays empty) and drops the
  room list from MIoT 2.40 once back on its base, so
  `automation.aspiradora_anotar_tarea` asks the robot once a minute while it's off
  its base and copies the rooms into `input_text.aspiradora_ambientes_tarea` and
  mopping (2.96 = 2) into `input_boolean.aspiradora_trapeo`. It asks rather than
  reading the integration's attributes because those lag: a kitchen clean's
  room list showed up 8 min in. "When it finishes the kitchen"
  is therefore "when a clean that included the kitchen ends", which is the robot
  charging again (status 2 or 9; a recharge mid-clean is 3, a mop wash 7/12/20).
- **Every AC the vacuum switches is announced.** The drying run pushes which rooms
  it mopped and which units it put in dry, and the timer's end pushes which it
  turned off and which it left because somebody changed their mode, through
  `script.avisar_celu` on the same `Aires` channel and tag as the AC automations.
- **Spare parts.** A brush, the filter or the mop crossing below 10 % adds an
  item to `todo.lista_de_la_compra`.
- **The kids' room stays off the map.** It's up a staircase with no railing;
  every whole-house clean goes wherever the map reaches, so it must not be
  mapped.
- **A push when it gets stuck** (`vacuum.aspiradora` in `error` for a minute).
- **Spanish labels.** `sensor.aspiradora_estado` maps the status code, and the
  `xiaomi_miot: translations` block renames the select options; Xiaomi Miot maps
  them back when writing. The status itself isn't translated there, since the
  integration reads it to set the vacuum's state.
- **Totals for Grafana**: `sensor.aspiradora_limpiezas`,
  `_superficie_limpiada` (m²) and `_tiempo_limpiando` (min), `total_increasing`,
  plus `binary_sensor.aspiradora_limpiando`; the `vacuum` domain has no
  Prometheus series of its own. They are trigger-based and add up one finished
  clean at a time: each clean's record moves the robot's last-clean time
  (`sensor.aspiradora_ultima_limpieza`, MIoT 2.17), and 2.6 cleaning-area
  (hundredths of a m²) and 2.7 cleaning-time (s) then hold that clean's figures.
  The robot's own lifetime record (10.3) stopped answering over miIO once it
  held a few cleans, and the integration polled it in one batch with the room
  list, so both failed ("No response from the device"); the package's
  `device_customizes` drops 10.3 from the poll. The totals were seeded by hand
  on 2026-12-04 (23 cleans, 408.8 m², 527 min: the record's last 8 plus 15
  rebuilt from HA's history); a fresh PVC starts them from 0.
- **The Info button stays out of the recorder's way.** Xiaomi Miot's
  `button.aspiradora_info` (hidden, nothing reads it) holds every property of
  the robot as attributes, ~9 KB, plus `updated_at`, the last poll's time. Its
  check for unchanged attributes never matches (it keeps an `info: null` key
  the fresh data lacks), so it rewrites the button on every poll, ~5 s. With
  `updated_at` in the attributes each write was a state change and a new 9 KB
  row: ~18,000 a day, top of *Entidades más activas* in Grafana, and 181,680 of
  the recorder's 721,533 states (~1.6 GB of a 1.94 GB database) over the
  10-day retention on 2026-12-16. The package's `exclude_state_attributes:
  [updated_at]` (xiaomi_miot 1.1.6 reads it from the YAML block, for all its
  entities) leaves the attributes equal between polls, so HA keeps the state
  and only a real property change records a row.

> Fresh-PVC recovery: install Xiaomi Miot from the Marketplace, restart, add it
> as *host/token* with `aspiradora.lan` and the token, then rename the entities
> to `*.aspiradora_*`, hide all but the vacuum, set its name and alias, and turn
> `input_boolean.aspiradora_automatica` and `aspiradora_noche` on, tick the
> midnight rooms and hide `script.aspiradora_limpiar_ambientes`. The token comes from
> [Xiaomi-cloud-tokens-extractor](https://github.com/PiotrMachowski/Xiaomi-cloud-tokens-extractor)
> (server `us`) and changes whenever the robot is paired again in Mi Home.

## Front door lock

The front door has a **Xiaomi Self-Install Smart Lock** (`xiaomi.lock.d100e`):
a motor over the inside thumb-turn plus a keypad outside (fingerprint and code).
It runs on batteries and its Wi-Fi sleeps: it answers neither ping nor miIO on
the LAN and only keeps its link to Xiaomi's **`us`** cloud. Host/token, as for
the vacuum, is therefore impossible, and it comes in through the official
**Xiaomi Home** integration (`XiaoMi/ha_xiaomi_home`, from the Marketplace).
That one subscribes to Xiaomi's cloud MQTT, so a property change or an event
reaches HA within seconds. The Pi-hole reservation (`cerradura`, `.90`) only
names it.

Setup (account linking, done once):

- Server **United States**, and under advanced options a device filter that
  **includes only the lock**. Without it the vacuum comes in a second time,
  next to its Xiaomi Miot entities.
- The OAuth login returns to `http://homeassistant.local:8123/api/webhook/…`,
  which doesn't resolve here. Replace `homeassistant.local:8123` in the address
  bar with `192.168.0.100:8123` and keep the rest of the URL.
- The integration's language is **English**, plus a local name override. The
  vendor's translation file has `NA` for 260 of its 270 English strings (and the
  Spanish ones), and the integration keys each event's attributes by the
  argument's translated name, so every argument of an opening came in as `NA`,
  overwriting the others. [`scripts/xiaomi_home_names.py`](../scripts/xiaomi_home_names.py)
  builds the override from the official spec and writes it to
  `.storage/xiaomi_home/miot_specs_multi_lang/` (it overrides every string, so
  the states the packages compare against, `Lock`/`Unlock`/`Open`/`Close`/…, are
  the spec's whatever the vendor ships). The event arguments get short names:
  `Operation`, `Alarm`, `Key ID`, `Result`, `Time`.
- The entities are renamed to `*.cerradura_*` in the entity registry. Visible:
  `sensor.cerradura_pila`, `_pila_teclado` (battery %) and
  `event.cerradura_aperturas` / `_alarmas`. Disabled: everything that opens the
  door or manages users and codes (the `notify.*` actions and the unlock
  buttons), the Matter pairing code, and raw timestamps and serials. Hidden: the
  rest, settings included (auto-lock, tones, delays), which still work in
  automations. Google Assistant exposes every `switch` and `sensor` that isn't
  hidden, and one of those switches turns voice unlocking on.

> Fresh-PVC recovery: install Xiaomi Home from the Marketplace, link the account
> as above, set the language to English, run
> `scripts/xiaomi_home_names.py urn:miot-spec-v2:device:lock:0000A038:xiaomi-d100e:2 --install`,
> reload the entry and redo the registry renames.

**Locking and unlocking go through Matter, not Xiaomi Home.** No remote action
in the spec works from HA through the cloud: `ble-lock` is rejected
(`-704220025`, parameter count mismatch; the BLE actions are for a phone next to
the lock), and `remote-*` and `voice-*` take a `Secret` only Mi Home has. The
voice pair is what Xiaomi gives voice assistants, and needs *voice unlock* and a
voice password set in Mi Home. The lock also speaks **Matter**, over
**Thread**, which controls it with no secret through the border router on the
Pi ([Thread](#thread)). Paired 2026-12-15: a pairing window from Mi Home (it
only advertises over Bluetooth), then *Add Matter device* in the HA app next to
the door. That gives `lock.puerta_principal` (device "Cerradura", which is the
name Google uses), and through it Google Assistant: locking works as
is, unlocking needs `secure_devices_pin` in the `google_assistant:` block of
the PVC's `configuration.yaml`. Set it by hand there and never in git (the repo
is public; `googleAssistant.secureDevicesPin` stays empty). Each Matter fabric
keeps the lock's radio a little busier, so expect the battery to go faster than
on Mi Home alone.

[`packages/cerradura.yaml`](../charts/home-assistant/packages/cerradura.yaml)
adds:

- **`lock.cerradura` ("Cerradura"), the one entity the app and Google show.**
  A template lock: *Abierta* while the door is open, otherwise the Matter lock's
  state; lock and unlock go to `lock.puerta_principal`, and locking with the
  door open fails with an error, because the bolt would stick out and the door
  wouldn't shut. The entities behind it are hidden in the entity registry
  (UI state, not git): `lock.puerta_principal`, the door and the bolt sensors.
  So the Security panel shows one tile, and Google, which skips hidden
  entities, controls the template lock. Automations read the hidden ones.
  Both lock devices and these entities are in the area *Cocina*.
- `binary_sensor.puerta_principal` (door, from the lock's own door sensor).
  It's **trigger-based**: it changes only on `Open`/`Close`, so it keeps its
  state while the cloud entity flaps to `unavailable`, and a `for:` on it
  isn't reset every few minutes. `binary_sensor.puerta_principal_pestillo`
  (`lock` class: `on` = unlocked; only `Lock` counts as locked,
  `LockTongueProtruding` is the latch out with the deadbolt back) feeds Grafana.
- **Telegram alerts**: the lock's alarms (wrong fingerprint or code several
  times, the duress fingerprint, door left open or unlocked (23:00-07:00
  only), keypad forced),
  the motor failing to lock or unlock, a reported fault, and the outside keypad
  coming unpaired. Low batteries (under 20 % for an hour) and two hours without
  the cloud are in `salud.yaml`.
- **It locks itself** through `script.cerradura_trabar` (Matter, then a
  Telegram message saying whether the bolt went; with the door open it only
  reports): at **01:30**, when the evening lamps go off, and 15 min after an
  unlock between 01:30 and 06:00 (`cerradura_sin_trabar_de_noche`); and when
  the house empties (`cerradura_casa_vacia`: `casa_ocupada` `on` → `off` with
  the kids out, so 30-90 min after the last phone leaves).
- **Door-open nudges** on Telegram: rain, a storm or a 35 km/h wind due within
  2 h while the door is open (`binary_sensor.mal_tiempo_cerca` in `weather.yaml`,
  from met.no's hourly forecast; one message every 2 h at most), and the door
  still open half an hour after sunset with someone home.
- **Who came in** (`cerradura_quien_entro`): an opening from the keypad
  (fingerprint or code) by anyone but Fede, with the method and Key ID. Who
  owns each key is in
  [`custom_templates/cerradura.jinja`](../charts/home-assistant/custom_templates/cerradura.jinja);
  fingerprints and codes are numbered apart. The fingerprints there were matched
  to Pi-hole arrivals, not tested one by one, so the message carries the Key ID
  to catch a wrong one.
- The kitchen and living ACs switch off with the door open: see
  [Front door open](#front-door-open).
- Running counts for Grafana: `sensor.cerradura_operaciones` (the total), one
  sensor per way of opening (`sensor.cerradura_abrio_huella`, `_clave`, `_app`,
  `_mano`, `_emergencia`) and locking (`sensor.cerradura_trabo_mano`,
  `_teclado`, `_app`, `_sola`), plus `sensor.cerradura_fallas` and
  `sensor.cerradura_alarmas`. Not attributes of one sensor: HA's prometheus
  doesn't export a sensor's attributes
  ([monitoring](monitoring.md#home-assistant-metrics)).
- `sensor.puerta_principal_veces_abierta`, how many times the door was opened,
  locked or not, for Grafana. Two openings in three last under a minute, under
  the 1-min scrape, so HA counts them itself.

An event entity's state is the time of its last event. The lock's entities flap
to `unavailable` every few minutes and come back showing that event again, as a
restore at start does, so every consumer skips changes from
`unavailable`/`unknown` and checks the time is under 5 min old (the age check
alone let one alarm through three times). Operation codes are listed at the
top of the package.

## Outdoor lights (Shelly) — see [docs/shelly.md](shelly.md)

The two outdoor lights (`light.afuera_interruptor_puerta_principal` /
`…_escalera`) are Shelly 1 Mini Gen4 relays. Home Assistant sees them as two
ordinary, independent lights and drives them that way — but **either wall
switch drives both lights**, and that logic runs **on the devices**, not here.

Do **not** add an HA automation on their inputs
(`binary_sensor.…_entrada_0`): the device script already acts on that event, and
two controllers on the same input fight each other. That exact mistake produced a
long, intermittent debugging session — the full story, and the rest of the Shelly
setup, is in [docs/shelly.md](shelly.md).

### Dusk/dawn schedule

[`packages/luces_afuera.yaml`](../charts/home-assistant/packages/luces_afuera.yaml)
turns both on at sunset and off at sunrise. This used to be a **Google
Home automation** (Google's cloud, nothing in git); if that one is still in the
app, delete it, otherwise two schedulers drive the same relays.

It does not violate the one-controller rule above: that rule is about reacting to
`input:0`, and these automations only call `light.turn_on`/`turn_off` on the
relays — the same thing an operator does from the app, which raises no input
event.

Both automations also trigger on `homeassistant.start`. A sun trigger fires once
and is not replayed, so an HA restart across the sunset moment (an OOMKill, a
deploy, a Pi reboot) silently loses that day's switch — the restart trigger
re-evaluates and corrects it. The conditions bound the catch-up so it never
overrides a deliberate manual change: the on-side only applies between sunset and
local midnight, the off-side only during the day.

They also trigger on either relay coming back from `unavailable`, with the same
conditions. The Pi and the APs are on a UPS but the relays aren't, so a power cut
at the sun event leaves the call with nowhere to go, and the relays return with
`initial_state: restore_last`. On 2026-10-31 a cut from 06:21 to 07:02 spanned
sunrise and the lights came back on for the rest of the morning. Now a return
during the day turns them off, and one between sunset and midnight turns them on.

> **The two catch-up windows must not overlap.** Both automations share the
> catch-up triggers, so any instant where both conditions hold is an instant
> where starting HA runs *both* — one turning the lights on, the other off, with
> the winner decided by a race. The two windows meet at sunset and do not
> overlap: the off-side's `before: sunset` closes exactly where the on-side's
> `after: sunset` opens. Any offset added to one side has to be added to the
> other (and to the on-side's sun trigger), or dusk — the very window the
> catch-up exists to cover — becomes the overlap.

## Bedroom table lamp (WiZ Squire)

The bedroom table lamp (*Velador dormitorio*) is a **WiZ Squire** (`ESP20_DHRGB_01B`), a portable RGB table
lamp with two light zones. HA's core `wiz` integration drives it **locally**
over UDP `38899`, with no WiZ cloud in the path. `wiz` is a config-flow
integration, so git doesn't hold the entry. Git only holds the address it points
at: the reservation `velador-dormitorio` → `192.168.0.60` in
[charts/pihole/values.yaml](../charts/pihole/values.yaml) (decade `.6x`, WiZ
lights).

Setup, in order:

1. **Provision it with the WiZ app** onto the `IoT-Fede` SSID, and turn on
   **Allow local communication** in the app's settings. It ships **off**: the
   lamp answers ping but ignores UDP `38899`, and the integration can't reach it.
2. **Pin its address.** Copy the MAC from `dhcp.leases` (the lamp registers as
   `wiz_<last 6 hex of the MAC>`) into the reservation, then power-cycle the lamp
   so it takes `.60`.
3. **Add it to HA.** Add **WiZ** under Settings → Devices & services with host
   `192.168.0.60`. Put the device in the *Dormitorio* area as *Velador
   dormitorio* and rename its entities to `light.velador_dormitorio` and
   `*.velador_dormitorio_*`.
4. **Update the firmware** from the WiZ app. Per-zone control works on
   `1.38.0`, with the zone index described under
   [Per-zone control](#per-zone-control-velador_dormitorioyaml). The lamp shipped on `1.24.2`, which **ignores the zone index**: a
   `setPilot` with `"devices": 2` repaints both zones, and `getPilot` answers the
   same for either index, with no `devices` field in the reply. On that firmware
   the package below leaves both zone lights `unavailable`.
5. **Check that the zones answer on their own** before trusting the package
   below. This should change only one zone:

   ```bash
   echo -n '{"method":"setPilot","params":{"devices":2,"state":true,"r":120,"g":0,"b":255}}' \
     | nc -u -w1 velador-dormitorio.lan 38899
   ```

   Zone 1 (`devices: 1`) is the **top** head and zone 2 the **bottom** one; the
   template lights are named after them.

### Per-zone control (`velador_dormitorio.yaml`)

The current `wiz` integration exposes the lamp as **one** `light`, so both zones
always share a state and colour. Its dual-head balance,
`number.velador_dormitorio_relacion_de_cabezal_doble`, is `unavailable` on
`1.38.0`: the lamp no longer reports `ratio`. The WiZ local API can address
each zone, though, with an index that is **not symmetric** on `1.38.0`:

| Call | Zone 1 | Zone 2 |
|---|---|---|
| `setPilot` `params.devices` | `1` | `2` |
| `getPilot` `params.devices` | `0` | `1` (`2` → `Invalid params`) |
| `devices` in the `getPilot` reply | `1` | `2` |

`getPilot` with no `devices` answers for zone 1 and leaves the field out.
`getModelConfig` reports `devTotal: 2`.
[`packages/velador_dormitorio.yaml`](../charts/home-assistant/packages/velador_dormitorio.yaml)
builds two lights on top of it:

- `sensor.velador_dormitorio_zonas` polls `getPilot` for both zones every 15 s
  and keeps each raw result in the `zona_a`/`zona_b` attributes. A reply only
  counts for the zone named in its own `devices` field.
- `light.velador_dormitorio_zona_a` (*Velador dormitorio arriba*) /
  `_zona_b` (*Velador dormitorio abajo*) are template lights. They read
  state, brightness, RGB and colour temperature from those attributes, and their
  actions call `script.velador_dormitorio_zona`. That script sends a `setPilot`
  through `shell_command.wiz_enviar` (luces_colores.yaml) and refreshes the sensor
  right away.
- If the lamp doesn't answer, both lights go `unavailable`. They don't keep a
  stale state.
- Each zone light has WiZ's scenes as **effects** (`effect_list`, Spanish names
  mapped to `sceneId` in the package's `escenas` variable, without Rhythm, which
  needs the app's music sync). `set_effect` sends `sceneId` to that zone only (a
  scene applies per zone on `1.38.0`); the group merges both lists, so an effect
  set on the group lands on both zones. A scene set from the WiZ app shows up as
  the zone's effect.
- In a WiZ scene (set from the app) a zone reports only `sceneId` and `dimming`,
  with no colour or temperature. A zone light that has never had a colour mode
  then shows no brightness in HA, until a plain colour or white is set on it.

A change made from the WiZ app shows up in HA within one poll. The integration's
own `light.velador_dormitorio` still drives both zones together. It's hidden
from Google (see below), but it stays in HA for whole-lamp automations.

**After a power cut** the lamp can come back on at full in warm white (scene 11,
its default pilot) even when it was off. On 2026-10-31 a cut of a few seconds did
it, while a 40-minute one that morning left it off. The lamp's power-on setting
(`po`) is already on and doesn't prevent it. The other WiZ lamps on the same cut
stayed off. So the package puts each zone back the way it was:

- `sensor.velador_dormitorio_ultima_consulta_dns` reads from Pi-hole the lamp's
  last DNS query (`eu.mqtt.wiz.world` / `ntp.wiz.world`). The lamp only queries
  them when it joins the network, a few times a week. Polling the lamp can't
  tell a boot apart: it has no uptime, and a short cut fits between two polls.
- `sensor.velador_dormitorio_guardado` keeps the zones' pilots (`actual`), the
  pilots before the last change (`anterior`), and when that change happened. A
  poll with a zone missing doesn't count.
- *Velador dormitorio - Restaurar después de un corte de luz* fires on a fresh
  query. If the change landed up to 30 s before that query, the boot caused it,
  and the automation sends `anterior`. Otherwise the poll hasn't seen the boot
  yet, and it sends `actual`. A network rejoin without a boot resends what is
  already there.

**One lamp in the HA UI.** The package also defines a light group,
`light.velador_dormitorio_grupo` (*Velador dormitorio*), over the two zone lights.
It's the lamp's single tile: on/off and brightness drive both zones, and its
more-info dialog lists each zone with its own controls (HA ≥ 2025.8). It lands as
`light.velador_dormitorio_2`, because the wiz entity already holds the plain id,
and is renamed to `_grupo` in the registry.

The group's dialog only lists members that **aren't hidden**, and the
auto-generated Overview shows every entity that isn't hidden, so the two can't
both hold on an auto-generated dashboard. The zone lights therefore stay visible,
and the **Overview is a saved (storage-mode) dashboard** since 2026-10-07: a copy
of the auto-generated layout with the group as the lamp's only light. A saved
dashboard doesn't pick up new devices on its own; add them by hand, or delete its
config (`lovelace/config/delete` over the WebSocket API) to go back to
auto-generated.

The rest is entity-registry state in `.storage`, not git: `light.velador_dormitorio`
(the wiz entity), `sensor.velador_dormitorio_zonas` and
`script.velador_dormitorio_zona` are `hidden_by: user`, the zone lights carry the
*Dormitorio* area (template entities have no device to inherit it from), and the
dead dual-head ratio entity is `disabled_by: user`. Hidden entities keep working.
The zone lights' names (*arriba* / *abajo*) are also set in the registry: a
template light keeps the name it first registered with, so renaming it in the
package alone changes nothing in the UI or in Google. The package's `unique_id`s still
read `lampara_dormitorio_*`, the lamp's name before the wall-switch
[bedroom lamp](#wall-switch-lamps) took it: changing them would mint new
entities and lose all of this. On a fresh PVC the package
names apply as they are; elsewhere, redo these in the UI (entity → settings).

### When the integration gets zones

Independent Zone A/Zone B entities are pending upstream in
[home-assistant/core#177502](https://github.com/home-assistant/core/pull/177502),
which was validated on the Squire. **If it merges as it stands today, it replaces
this workaround**: the `wiz` integration creates both zone lights itself and
keeps them updated with the lamp's push updates instead of a poll. That isn't
automatic here. Once an HA release with it is pinned in
[values.yaml](../charts/home-assistant/values.yaml):

1. The existing `light.velador_dormitorio` becomes Zone A (same id) and Zone B
   appears as a new entity. Rename it to `light.velador_dormitorio_zona_b`.
2. Delete `packages/velador_dormitorio.yaml`, then remove the `restored: true`
   orphans its entities leave behind
   (`config/entity_registry/remove` over the WebSocket API).
3. Re-point whatever used `light.velador_dormitorio_zona_a` to
   `light.velador_dormitorio`, and swap the Google `entity_config` override:
   the integration's two entities become the exposed ones.

Read that PR's final release notes before doing this: the entity names or the
split could still change before it merges.

**Google Home.** Lights reach Google through HA's `google_assistant` (the `light`
domain is exposed by default). Google gets the two zone lights; the wiz
whole-lamp entity and the group get `expose: false` in `entity_config`
([values.yaml](../charts/home-assistant/values.yaml)), so Google shows two lights,
not four. The zones also carry an explicit `expose: true`, so they stay in Google
even if they're hidden in the HA UI (a hidden entity counts as auxiliary, which
`expose_by_default` skips). The same
rule keeps the hidden helper script from showing up in Google as a scene. The
init container writes that block **only once**, so on the current PVC add the
lines by hand to `/config/configuration.yaml` and restart HA (same as the TV
overrides). Do **not** also link the WiZ action in the Google Home app,
or the lamp shows up twice.

## Presence

[`packages/presencia.yaml`](../charts/home-assistant/packages/presencia.yaml)
tells who is home from the phones' DNS traffic on Pi-hole, not from GPS:

| Entity | Phone | Found by | Home while the last query is under | Used for |
|---|---|---|---|---|
| `binary_sensor.fede_en_casa` | Fede's | IP `192.168.0.80` (`client_ip`) or DHCP hostname `motorola-edge-70.lan` (`client_name`), the newer | 30 min; 45 if that query was 00:00-08:00 or the battery is 5-15 %; never at 0-4 % | **The only presence that triggers anything**: AC arrival, evening lamps |
| `binary_sensor.irupe_en_casa` | Irupé's | DHCP hostname `S22-de-Irupe.lan` (`client_name`) | 90 min | Only through `casa_ocupada` |
| `binary_sensor.casa_ocupada` | either | — | — | "Somebody home": presence simulation, AC schedules, empty-house AC off and front-door lock |

Pi-hole is the LAN's DNS server, so a phone on the home Wi-Fi keeps querying it,
asleep or not, and a phone away never does. One `rest` sensor per phone polls
`/api/queries?…&length=1` every minute (`sensor.celu_*_ultima_consulta_dns`,
the time of the last query). `casa_ocupada` exists for when Irupé minds the
house: with her there the simulation stays off and the ACs aren't cut.

- **Why 30, 45 and 90 min.** By day Fede's phone, idle at home, stays under 20 min
  of silence on Pi-hole, so 30 min still catches a short outing (a 42-min one
  on 2026-10-27). Overnight it sleeps deeper: on 2026-10-28 it went 32 and
  28 min silent between 02:55 and 04:27, and the 32 was a false departure and
  arrival at 03:27 that turned the living and kitchen ACs on. So a last query
  between 00:00 and 08:00 gets 45 min. The window is on the query's time, not
  on `now()`, so the limit doesn't drop to 30 at 08:00 under a phone that is
  still asleep. Irupé's Samsung sleeps deeper still: up to 56 min overnight, so
  hers is 90 all day. Arriving is detected at the first query, about the moment
  the phone joins the Wi-Fi; leaving, 30, 45 or 90 min after the last one.
- **Fede's battery moves the limit too**
  (`sensor.motorola_edge_70_battery_level`, from the companion app):

  | Battery | Away after |
  |---|---|
  | 16-100 % | 30 min (45 overnight) |
  | 5-15 % | 45 min: a low phone saves power and queries less |
  | 0-4 % | never: the phone is about to die or dead, and a dead phone isn't a departure |

  At 0-4 % he stays home until the phone queries again or reports a higher
  level, so leaving with a dying phone reads as home (no empty-house AC off, no
  presence simulation) until it's charged. With the battery sensor unavailable
  it counts as full.
- **Unavailable until the first poll and while Pi-hole doesn't answer.** Every
  consumer triggers on `off` or `on` only, so neither an HA nor a Pi-hole
  restart is a departure or an arrival. The `rest` sensor doesn't restore its
  state, so a stale timestamp never survives a restart. With no query in
  Pi-hole's 24 h window it reads the epoch: away.
- **Fede's phone is found by IP and by hostname.** With its device MAC it gets
  the `celu-fede` reservation in
  [`charts/pihole/values.yaml`](../charts/pihole/values.yaml), and Pi-hole files
  its queries under that name and IP. Android keeps the MAC setting per SSID, so
  on an SSID where it still randomizes (2026-12-15 it moved to one and read away
  for a day at home) it gets a pool address and Pi-hole files it under the
  hostname it sends over DHCP, `motorola-edge-70.lan`. Neither query sees both
  cases, so there are two sensors (`sensor.celu_fede_ultima_consulta_dns`,
  `sensor.celu_fede_mac_aleatoria_ultima_consulta_dns`) and the newer query
  counts; Fede is unavailable unless both answer. **Irupé's always randomizes
  its MAC** (a new one per network), so it's found by hostname only. Renaming a
  phone breaks its hostname query. Pi-hole's login is off, so the API needs no
  password.
- **The VPN left on at home counts too.** A tunnel up at home sends the
  phone's DNS through the wg-easy pod, so Pi-hole stops seeing it. The `rest`
  sensor `sensor.celu_*_ultimo_handshake_en_casa` reads wg-easy's metrics
  (in-cluster, every minute) and renders the time of the phone's last
  WireGuard handshake while its endpoint is inside the house: the home's
  public IP (the client dials `wg.agu.com.ar`, and from the home Wi-Fi the
  router's NAT loopback rewrites the source to it) or `192.168.0.x` (a client
  configured to dial the Pi directly), the public IP kept in
  `sensor.ip_publica_de_casa` from Cloudflare's trace every 5 min. The newer of
  the two timestamps is what the limits above apply to; a handshake comes
  every 2 min while the phone moves traffic, so the limits fit it too. Each
  phone's WireGuard client is found by its tunnel IP (`10.8.0.2` Fede's,
  `10.8.0.3` Irupé's), which stays put across renames. Off or unreachable,
  wg-easy just adds nothing (a restart reads "no handshake" until the phone
  sends traffic). The parsing lives in
  [`custom_templates/wireguard.jinja`](../charts/home-assistant/custom_templates/wireguard.jinja).
- **Fede's fingerprint at the front door counts too.** The keypad is outside,
  so a fingerprint opening is always an arrival: `sensor.fede_ultima_huella_puerta`
  keeps the time of the last one made with one of his fingerprints, and it
  joins the two timestamps above, so he is home the moment he opens, before the
  phone joins the Wi-Fi. His fingerprints are listed by the lock's `Key ID`
  (`huellas_fede` in the package, read off `event.cerradura_aperturas` after
  opening with each finger); with the list empty it adds nothing. See
  [Front door lock](#front-door-lock).
- **What breaks it on the phone:** a Private DNS hostname (DNS over TLS to
  someone else skips Pi-hole), a VPN other than ours, or Wi-Fi off at home. Private
  DNS **Automatic** is fine: Pi-hole doesn't serve DNS over TLS, so the phone
  falls back to plain DNS.

Not used, and why: the `person`s' GPS (`zone.home`), which sat at `not_home`
for a whole day at home with 100 m accuracy on a 100 m zone; ping, which an
idle Android phone doesn't answer; and the ARP cache Pi-hole parses, whose
`lastSeen` for the phone lagged an hour behind its DNS queries.

## Evening lamps

[`packages/luces_adentro.yaml`](../charts/home-assistant/packages/luces_adentro.yaml)
runs the evening of the bedroom and office table lamps (*Velador dormitorio*,
*Velador oficina*), the stairs lamp to the kids' room (*Lámpara escalera*) and
the living-room lamp while Fede is home
([`binary_sensor.fede_en_casa`](#presence) `on`):

| Trigger | Effect |
|---|---|
| Sunset + 10 min | The lamps that are off come on at **100 %**, warm white (2700 K); the living room at **80 %**. One already on keeps its brightness and colour |
| Every 5 min until 23:30 | Ramp: lamps following it go down in a straight line to **10 % at 23:30**, then hold (the living room's line runs 80 → 10, curva.jinja `nivel`) |
| Fede gets home inside that window | Lamps that are off come on at the ramp's current level, in the same whites |
| 01:30 | The four lamps **off** while anyone is home, Fede or not (own automation, `luces_adentro_apagar`) |
| PC-Fede goes off between 01:30 and dawn | The four lamps **off**: with the PC on at 01:30, the turn-off waits for it |

The stairs and living-room lamps are [wall-switch lamps](#wall-switch-lamps):
this only reaches them while their switch is left on (off at the wall they're
`unavailable`). The office and bedroom wall-switch lamps aren't part of it. The
ramp is the same line as the wall-switch curve (`nivel` for the living room), so
the two agree.

- **The ramp only lowers a lamp that is following it.** One dimmed by hand sits
  below the ramp; one turned up by hand sits above where the ramp was 30 min
  ago. Both are left alone for the rest of the night. The ramp sends brightness
  only, so a colour or scene picked in the evening stays.
- **A tick with nothing to lower isn't a run.** That check is in the automation's
  top-level condition, so outside the window, or with no lamp following the ramp,
  the tick never reaches the [run counter](monitoring.md#home-assistant-metrics).
  While lamps follow it, it does run every 5 min, about 44 times a night.
- **Nothing between 23:30 and 01:30**: the lamps hold at 10 % until the 01:30
  turn-off. That one only skips an empty house (`casa_ocupada` `off`), where
  the [presence simulation](#presence-simulation) keeps its own off time.
- **No HA-start catch-up.** A restart past sunset + 10 doesn't turn them on;
  the next 5-min tick resumes the ramp on lamps that are on.
- The window starts from `sun.sun`'s `next_setting` time of day (today's or
  tomorrow's sunset, a minute or two apart).

**It never overlaps the [presence simulation](#presence-simulation)**, which
drives the same lamps while the house is empty: one needs `fede_en_casa` `on`,
the other `casa_ocupada` (Fede or Irupé) `off`. With Irupé minding the house
neither acts. When he gets back, the lamps the simulation left on are below
this ramp or less than 30 min ahead of it (the simulation's bedroom/office
ramp reaches 10 % at 23:00, not 23:30; the living room holds 30 % from 22:30),
so they hold until the ramp comes down to them, or follow it at once. When the
house empties, the simulation takes over.

### Office table lamp while PC-Fede is on

`binary_sensor.pc_fede_prendida` ([Computers](#computers)) is `on` while
`pc-fede.lan` has queried Pi-hole in the last 5 min, the same DNS trick as
[presence](#presence). While on, it queries every few seconds and never goes
quiet for more than ~2 min. Off, it is silent for hours, so the PC turning off
shows up 5-6 min later.

| PC | Office table lamp |
|---|---|
| Comes on (any hour, Fede detected or not) | Violet (`rgbw [7, 0, 255, 0]`) at **100 %** |
| Is on | Left out of the sunset turn-on, the arrival and the ramp |
| Goes off, Fede home, lamp on | Warm white at the ramp's level now: the ramp inside the window, **10 %** from 23:30 to 01:30, **off** after that and in daytime |
| Goes off, lamp already off | Stays off: switched off by hand before the PC, it isn't brought back |

`unavailable` (Pi-hole down, HA starting) counts as on, so the ramp never
repaints a violet lamp. If Pi-hole stays down, the table lamp stays out of the
ramp until it comes back.

## Bathroom light

The bathroom has a WiZ RGBW Tunable lamp (`light.lampara_bano`, reserved as
`lampara-bano` → `192.168.0.62`) and a **WiZ motion sensor** (battery, no
Wi-Fi of its own). The sensor is paired to the lamps in the WiZ app and talks
to them directly; they relay each motion change to HA over the same local
push as any other WiZ state change. With no WiZ lamp in its WiZ app room and
in range, HA never hears from it.

**The WiZ app rule does the switching.** HA only dresses the lamp:
[`packages/luces_bano.yaml`](../charts/home-assistant/packages/luces_bano.yaml)
fires when `light.lampara_bano` goes from `off` to `on` from **outside HA**
(the sensor's rule or the WiZ app: a state change with no user and no parent
context), sets its brightness and colour by the hour, and follows them while it
stays on. Every change is a straight line between these points:

| Time | Brightness | Colour |
|---|---|---|
| Until 21:00 (from sunrise + 1 h) | 100 % | 6500 K (cool) |
| 21:30 | 100 % | 5250 K |
| 22:00 | 90 % | 4000 K |
| 23:00 | 70 % | 4000 K |
| 00:00 | 40 % | 4000 K |
| 01:00 | 10 % | 4000 K |
| 02:00 → sunrise | 10 % | amber, `rgb(255, 110, 0)` |
| Sunrise + 1 h | 100 % | 6500 K |

So 22:30 is 80 %, 01:30 is 10 % at 3100 K. The curve
is `sensor.lampara_bano_brillo` (colour in its `kelvin` / `ambar` attributes),
recomputed every minute.

- **Nothing gets brighter before sunrise.** The night level holds until the sun
  is up and then rises over an hour, whatever the date; a fixed 07:00 would be
  in the dark half the year.
- **Amber is the one step.** It is RGB, so it can't sit on a white line: the
  lamp crosses into it at 02:00 and out at sunrise, both times at its warmest
  white (2200 K), where the change is smallest.
- **It follows the curve only while the lamp is still on it** (same brightness
  ±2 %, same white ±50 K or still amber). Anything set by hand, from HA or the
  app, stays until the lamp next comes on.
- **Not the wiz occupancy entity.** HA's `binary_sensor.bano_lampara_bano_ocupacion`
  is not a motion reading: it mirrors the lamp's on/off only when the change
  came from the sensor (`src: pir`), and ignores every other change. So after
  the sensor turns the lamp on and HA or the app turns it off, it stays `on`
  until the sensor's own timeout turns the lamp off, and a trigger on it never
  fires in between (seen on 2026-10-26: stuck `on` while the lamp went off and
  back on four times). The entity is created on the lamp's first `pir` push.
- **A turn-on from HA is left alone** (UI, Google Assistant, a script or
  automation: the state change carries a user or a parent context), so a light
  set by hand keeps what was asked for. A turn-on from the WiZ app is
  dressed like the sensor's: HA can't tell them apart.
- **Coming back from `unavailable` doesn't count** (power cut, Wi-Fi drop): the
  lamp may already be at a level someone chose.
- **The lamp comes on in the app rule's mode first**, then HA corrects it
  ~150 ms later (measured: `pir` push → HA's `udp` command). Set the rule's
  light mode to warm and dim (the 02:00 look) so the step is invisible at
  night; by day it only gets brighter.
- **The app rule's timeout turns the lamp off.** Nothing here turns it off.
- Amber has no blue channel at all; on a tunable-white lamp without RGB, HA
  turns it into its warmest colour temperature (2200 K on WiZ).

## Wall-switch lamps

The office and the bedroom each have a WiZ RGBW Tunable on a **plain wall
switch**, and so do the stairs to the kids' room, the living room and the office
table lamp (*Velador oficina*, also one of the [evening lamps](#evening-lamps);
while PC-Fede is on it is violet and this curve leaves it alone):

| Lamp | Entity | Reservation |
|---|---|---|
| *Lámpara oficina* | `light.lampara_oficina` | `lampara-oficina` → `192.168.0.64` |
| *Velador oficina* | `light.velador_oficina` | `velador-oficina` → `192.168.0.61` |
| *Lámpara dormitorio* | `light.lampara_dormitorio` | `lampara-dormitorio` → `192.168.0.65` |
| *Lámpara escalera* | `light.lampara_escalera` | `lampara-escalera` → `192.168.0.66` |
| *Lámpara salón* | `light.lampara_salon` | `lampara-salon` → `192.168.0.63` |

Off at the wall means no power: HA sees the lamp go `unavailable`, and switched
back on it boots in its last state.
[`packages/luces_llave.yaml`](../charts/home-assistant/packages/luces_llave.yaml)
keeps them all in warm white (2700 K) at the table lamps' brightness curve, in
straight lines:

| From | To | Brightness |
|---|---|---|
| Sunrise | Sunrise + 1 h | 10 % up to 100 % |
| Sunrise + 1 h | Sunset + 10 min | 100 % |
| Sunset + 10 min | 23:30 | 100 % down to 10 % |
| 23:30 | Sunrise | 10 % |

The curve is `sensor.brillo_segun_la_hora`, recomputed every minute. The living
room tops out at **80 %**: it gets the same line squeezed under that top
(`nivel`, [Lamp curves](#lamp-curves-custom_templatescurvajinja)), 80 % by day
down to 10 % at 23:30.

- **Switched on at the wall** (`unavailable` → `on`), a lamp goes to the curve's
  level in warm white at once. It boots in its last state first, so it shows
  that for the moment HA takes to see it back.
- **While on, it follows the curve** as long as it still sits where the curve
  was (±2 %). A level set by hand stays until it's next switched on at the
  wall. An `off` from HA or the app isn't a power cut: the next `on` from there
  is left alone.
- **An HA start counts as a turn-on**: every lamp starts out as a restored
  `unavailable`, so each one that is on gets the curve's level as soon as the
  wiz integration loads it, a level set by hand included. Not while the
  presence simulation runs (below).
- **A colour or a scene from the app stays** while the lamp is on: only the
  brightness follows the curve. It goes back to warm white at the next
  turn-on at the wall, or at 07:00 ([Colours back to white](#colours-back-to-white)).
- **HA sees it back within a second.** A lamp off at the wall leaves its wiz
  config entry in `setup_retry`, whose backoff grows to 10 min, but at boot the
  lamp asks Pi-hole for `ntp.wiz.world` and HA picks it up at once: the office
  table lamp booted at 23:46:59 and was `on` in HA at 23:47:00 (2026-10-28).
- **Not while the [presence simulation](#presence-simulation) runs** (absence
  recorded, not paused): the curve isn't followed then, since the simulation
  dims the stairs and living-room lamps on its own ramps (the stairs 10 % at
  23:00, not 23:30; the living room 30 % at 22:30) and the two
  would pull them back and forth where the lines cross. A turn-on at the wall
  still gets the curve (an HA start doesn't); the simulation's next 5-min tick
  takes it from there.
- A new lamp on a wall switch joins by its entity in both `lamparas` and the
  `prendida` trigger.

## Colours back to white

A colour or a WiZ scene picked for a party lasts until the next morning.
[`packages/luces_colores.yaml`](../charts/home-assistant/packages/luces_colores.yaml)
(`automation.luces_volver_al_blanco_a_las_7`) puts the WiZ lamps back to their
white **without turning them on**, so the next turn-on (Google, the app, HA)
comes up in white instead of last night's colour:

| When | Lamps | White |
|---|---|---|
| 07:00 | Every one that is **off** | Warm white (2700 K); the bathroom its curve's white for that moment |
| A lamp turns off | That one, if it showed a colour or a scene and had been **on since before the last 07:00** | Same |

So a lamp still on at 07:00 keeps its colour until it's turned off, and a
colour picked during the day stays until the next 07:00. Only the colour
changes: brightness is left as it was.

- **How an off lamp changes colour.** A WiZ lamp that gets a `setPilot` with
  `"state": false` next to a `temp` stores that white and stays off; `getPilot`
  reads it back while it's off. Tested on the Squire (per zone, `devices` 1 and
  2) and the RGBW Tunable (2026-11-15). `light.turn_off` can't carry a colour,
  so this goes over UDP through `shell_command.wiz_enviar` (host + pilot), the
  same command the [bedroom table lamp](#bedroom-table-lamp-wiz-squire) uses.
- **Lamps:** both zones of the bedroom table lamp, the office table lamp, the
  office, bedroom and stairs wall-switch lamps, the living room and the
  bathroom. The office table lamp is left out while PC-Fede isn't `off`: its
  violet is the [PC's](#office-table-lamp-while-pc-fede-is-on), not a party.
- **Off at the wall is out of reach** (`unavailable`), and needs nothing: back
  on, the [wall-switch lamps](#wall-switch-lamps) get their white anyway.
- **An HA start counts as a turn-on**: it restores each lamp through
  `unavailable`, so a coloured lamp on since before 07:00 that is turned off
  after a restart keeps its colour until the next 07:00.
- A new WiZ lamp joins with its entity in `destinos` (host, and `devices` for
  a zone) and in the turn-off trigger.

## Kids calendar

[`packages/chicos.yaml`](../charts/home-assistant/packages/chicos.yaml) tells
whether Fede's kids are home, from the **"Chicos"** Google calendar. A day with
an event titled exactly "Chicos" (all-day blocks, often several days long) is a
**night they sleep here**. When the kids get home and when they leave depends on
`input_boolean.clases` (*Chicos con clases*, next to *Visitas* in the
[Aires dashboard](#the-aires-dashboard)):

| | Leave | Arrive |
|---|---|---|
| Holidays (`clases` off) | 15:00, the handover | 15:00 |
| School year (`clases` on) | 13:50, to school | 18:00 |

So at any moment:

- before the leave time they're home if **last night** was marked;
- between the two times (school year only) they're out;
- from the arrive time they're home if **tonight** is marked.

A block therefore runs from the arrive time on its first day to the leave time
the day after its last; on holidays it has no gap in between.

| Entity | Meaning |
|---|---|
| `calendar.chicos` | The calendar, a **Remote Calendar** config entry |
| `binary_sensor.chicos_noche` | Tonight is marked; attribute `anoche`: last night was |
| `input_boolean.visitas` | Override: while on, the kids count as home whatever the calendar says |
| `input_boolean.clases` | School year: leave at 13:50 and arrive at 18:00 instead of the 15:00 handover |
| `binary_sensor.chicos_en_casa` | The rule above, or `visitas` on; unavailable while `chicos_noche` has no value and `visitas` is off |

- **The calendar is UI state, not git.** Remote Calendar is config-flow only:
  it takes the calendar's **secret iCal address** (Google Calendar → the
  calendar's settings → *Integrate calendar*), which is a credential and lives
  in `.storage`. A fresh `/config` PVC needs it added again (Settings → Devices
  & services → Remote Calendar, name `Chicos`).
- **Refreshed every 15 min.** Remote Calendar downloads the iCal once a day, so
  the trigger-based `chicos_noche` calls `homeassistant.update_entity` on the
  calendar before each `calendar.get_events` for yesterday and today (title
  trimmed, case-insensitive; an all-day event's end date is exclusive). A change in Google
  lands within 15 min, and the 00:00 run rolls the day over.
- **`Visitas` overrides the calendar.** A checkbox in the first section of the
  [Aires dashboard](#the-aires-dashboard) for guests sleeping in the kids' room:
  while it's on, `chicos_en_casa` is `on` and the kids' unit follows Fede's
  bedroom exactly as on a marked night. It never turns itself off.
- **Consumers use it as a condition, never as a trigger** for the ACs: while
  the kids are home their unit follows Fede's bedroom in every
  [script](#air-conditioners-smartir--broadlink) (sensor not `off`) and
  [automation](#automatic-schedule-migrated-from-google-home) (sensor `on`).
  Otherwise nothing turns it on and no automation turns it off, but a button's
  off frame and the scheduled shutdown still reach it.
  [`aires_se_van`](#turn-off-when-the-house-empties) needs it `off`. The one
  trigger on it is the [kids' PCs left on](#computers) alert, which fires when
  it goes `off` with no night marked for tonight.

## Presence simulation

[`packages/simulacion_presencia.yaml`](../charts/home-assistant/packages/simulacion_presencia.yaml)
runs an evening routine on the bedroom, office, stairs and living-room lamps while
nobody is home, at different times every night. The outdoor lights already follow
dusk/dawn on their own ([luces_afuera.yaml](#duskdawn-schedule)); this adds a
room that changes during the evening.

**Tonight's schedule** is four timestamp sensors, drawn at 12:00 (a "night"
runs noon to noon, so an off time past midnight belongs to the evening before,
weekday included):

| Sensor | Window | Fri/Sat nights |
|---|---|---|
| `sensor.simulacion_presencia_lampara_prender` | sunset − 15 min, kept within 19:30-20:00, + 0-44 min | — |
| `sensor.simulacion_presencia_lampara_apagar` | 00:15 + 0-44 min | +60 min |
| `sensor.simulacion_presencia_salon_prender` | sunset − 30 min, kept within 19:00-19:30, + 0-44 min | — |
| `sensor.simulacion_presencia_salon_apagar` | 22:40 + 0-39 min | — |

The off window follows Argentine habits, not the house's own history (the lamps
have too little of it so far): an average bedtime around 01:00
([Samsung, 2021-2023](https://news.samsung.com/ar/un-estudio-de-samsung-revela-como-duermen-los-argentinos-y-sus-tendencias-de-sueno)).
The lamps follow the sunset so they don't come on in daylight in summer, when
the sun sets past 20:00 in AMBA. Once the recorder has a few months of the
lamps, their real times are a better source than national averages.

The sensors also draw on HA start, but keep a restored time that still
falls in tonight's window (with 5 min of slack, because the sunset moves between
the noon draw and a restart), so a restart never moves a time that already went
by. Only a stale schedule (HA down at noon) is drawn again. They're trigger-based
template sensors: the state comes back from the restore cache, nothing in
`.storage` is needed.

**An absence** is [`binary_sensor.casa_ocupada`](#presence) turning `off`:
neither Fede's nor Irupé's phone on Pi-hole (their 30/90 min of silence already
debounce it). `automation.simulacion_de_presencia_casa_vacia`
records it in **`input_boolean.simulacion_presencia_ausencia`**, which survives
a restart. After an HA start it waits for the sensor's first value: the sensor
reads Pi-hole's history, so it already knows whether the house emptied while
HA was down.

**What drives the lamps** (`automation.simulacion_de_presencia_lamparas`),
only while an absence is recorded, `binary_sensor.casa_ocupada` is `off` and the pause is off:

| Trigger | Effect |
|---|---|
| One of the four times | That pair's lamps on or off |
| The absence is recorded | Lamps reconciled with their window: on inside it, off outside |
| Pause switched off while away | Same reconcile |
| HA start | Same reconcile, after 1 min for the presence sensor's first poll |
| Every 5 min, inside the lamps' window | Ramp: re-dims the lamps that are on |

**The bedroom and office table lamps and the stairs lamp move together**, in warm white (2700 K). Their brightness
falls in a straight line from 100 % at tonight's on time to 10 % at 23:00
(WiZ's floor), then holds at 10 % until they go off. **The living room has its
own night**, so the house doesn't change all at once: on a little earlier,
3000 K, from 80 % (its `techo`) down to **30 % at 22:30**, held there until it goes off
around 23:00. Each group is one pass of a `repeat` in the automation, with its
own pair of sensors, colour temperature and ramp end. A turn-on, a reconcile or the ramp sends a
lamp the brightness for that moment, so a lamp turned on by a reconcile at 22:00
comes on at about 40 %.

A lamp already in the target state isn't touched. A reconcile also turns off a
lamp that is on outside the window: one left on in the morning goes off 30 min
after Fede leaves. Inside the window the ramp overrides a lamp's
colour, scene or brightness within 5 min, but it only touches lamps that are
on: one switched off remotely while away stays off until the next on time.

On 2026.9, `homeassistant: start` fires at `EVENT_HOMEASSISTANT_STARTED`, after
startup has finished, so the start delays don't hold up the boot.

**"Nobody home"** is [`binary_sensor.casa_ocupada`](#presence) `off`; with
Fede home the same lamps follow [Evening lamps](#evening-lamps) instead, and
with Irupé minding the house nothing drives them. Only those two phones count:
kids with a babysitter, guests, or someone home with a dead phone are invisible
to it. For
those there's **`input_boolean.simulacion_presencia_pausa`** (*Pausar simulación
de presencia*). While it's on, nothing in the package acts. Pausing doesn't turn
off what is already on.

**Coming back** (`automation.simulacion_de_presencia_volvio_alguien`) is the
sensor turning `on`: one DNS query from Fede's or Irupé's phone on the home
Wi-Fi. With an absence
recorded, it clears the absence and the pause. A pause covers one outing and
can't be left on by mistake. The lamps stay as they are. A return before the
absence was recorded changes nothing. The same check runs 5 min after an HA start, for someone who got back
while HA was down.

Entities it drives:

- **The bedroom table lamp goes through `light.velador_dormitorio_grupo`**, not the wiz
  entity. The group keeps its meaning after the upstream zone split (see
  [When the integration gets zones](#when-the-integration-gets-zones)); the wiz
  entity becomes zone A.
- **The office table lamp is `light.velador_oficina`** (*Velador oficina*), the
  wiz entity of the WiZ RGBW Tunable at `velador-oficina` (`192.168.0.61`).
- **The stairs lamp is `light.lampara_escalera`** (*Lámpara escalera*), the
  [wall-switch lamp](#wall-switch-lamps) at `lampara-escalera`
  (`192.168.0.66`). It only answers while its switch is left on. The office and
  bedroom wall-switch lamps are not part of the simulation.
- **The living-room lamp is `light.lampara_salon`**, the wiz entity of the WiZ
  RGBW Tunable at `lampara-salon` (`192.168.0.63`).

The helpers are **not on the saved Overview** (a storage-mode dashboard
doesn't pick up new entities; see the bedroom table lamp section above). Add the pause
there by hand, next to the schedule sensors if you want tonight's times in
view. The absence is an internal flag.

## Probes

A `startupProbe` tolerates HA's slow boot (up to ~150s) while keeping the
liveness/readiness probes lean, so the pod is marked Ready as soon as HA actually
responds — rather than after a fixed long `initialDelaySeconds`.

## Time zone

Two different clocks, and only one of them is in git:

- **`TZ` on the container** (`env` in `values.yaml`) stamps the **log lines**. It
  is set to `America/Argentina/Buenos_Aires`.
- **HA's own time zone** — what `now()`, `time` triggers and the scheduled
  automations use — is **`.storage` state** from onboarding (Settings → System →
  General). Git cannot set it, and a fresh `/config` PVC needs it re-picked, same
  as the network settings.

They are independent, so a mismatch is quiet: the automations fire at the right
local time while `home-assistant.log` reads three hours ahead. When correlating a
log line with an event, check which clock you are reading.

## Image pinning

`image.tag` is pinned to an explicit version (e.g. `2026.6.4`) and `Chart.yaml`
`appVersion` matches. Avoid floating tags like `stable` — they make ArgoCD report
"Synced" while the running image silently drifts. Bump both deliberately to
upgrade.

## Storage

`/config` is a `ReadWriteOnce` PVC (default 5Gi). The deployment uses the
`Recreate` strategy so a new pod doesn't fight the old one for the volume on a
single-node cluster.

## Upgrade downtime

A rolling upgrade is not possible: two HA instances would share the SQLite
recorder and `.storage`, run every automation twice, and both bind `:8123` on
the host network. Every upgrade is therefore a stop-then-start, kept short by
two settings:

- **`prePull`** — a PreSync hook Job runs the new image (`/bin/true`) before
  Argo CD changes the Deployment, so the pull happens while the old HA is still
  serving. The gap is HA's boot alone (~30-90 s on the Pi), plus the recorder's
  schema migration on some releases.
- **`terminationGracePeriodSeconds: 120`** — gives HA time to flush the
  recorder on the way out instead of being SIGKILLed at 30 s and repairing the
  database on the next boot.

Time-pattern triggers that fall inside the gap are not replayed, so bump the
version outside a scheduled automation's window.
