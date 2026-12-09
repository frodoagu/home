# k3s upgrades

k3s is the one piece Argo CD can't deploy: a binary and a systemd unit on the
Pi, installed by hand ([README step 3](../README.md#3--install-k3s)). Upgrades
go the same way, over SSH, one Kubernetes minor at a time.

What changes with k3s besides Kubernetes itself are the components it bundles
as HelmCharts in `kube-system`: Traefik, its CRDs, the Gateway API CRDs,
CoreDNS, local-path and metrics-server. Traefik is the one this repo
configures (`charts/traefik-config`), so its chart is what needs checking.

## Before upgrading

- **One minor at a time.** 1.35 → 1.36 → 1.37, never 1.35 → 1.37. Patch releases
  within a minor can be skipped.
- **Argo CD supports the target.** Check the tested Kubernetes versions for the
  Argo CD release in `charts/argocd` (`docs/operator-manual/tested-kubernetes-versions.md`
  at its tag).
- **Release notes.** Kubernetes' *Urgent Upgrade Notes* for each minor
  (`CHANGELOG/CHANGELOG-1.xx.md`) and the k3s release notes, whose table lists
  the bundled component versions.
- **No removed API in use:**
  `kubectl get --raw /metrics | grep apiserver_requested_deprecated_apis`
  (a `removed_release` that matches the target is a blocker).
- **The bundled Traefik chart.** Render the new one with k3s's values plus ours
  and diff it against the running one. k3s packs each chart's schema as
  `.schema.yaml`, which Helm never reads, so a value the new chart renamed is
  dropped without an error. Chart 42 did that to `logs.access`.

  ```bash
  V=v1.37.3+k3s1
  # Chart file name and k3s's own valuesContent for that release
  gh api "repos/k3s-io/k3s/contents/manifests/traefik.yaml?ref=${V/+/%2B}" --jq .content | base64 -d
  # The new chart, and the one running now
  curl -sfLO "https://k3s.io/k3s-charts/assets/traefik/traefik-<new>.tgz"
  kubectl get --raw "/static/charts/traefik-<current>.tgz" > current.tgz
  # Our values: spec.valuesContent of the HelmChartConfig
  helm template t charts/traefik-config -s templates/helmchartconfig.yaml
  # Render both (replace %{KUBERNETES_API}% in k3s's values first) and diff
  helm template traefik ./traefik-<new>.tgz -n kube-system --kube-version <k8s> \
    -f k3s-values.yaml -f ours.yaml
  ```

  Compare the Deployment args, the container and Service ports (the udp/443
  ports must render the same, see [tls.md](tls.md#helm-cant-add-the-udp-ports-to-an-existing-release))
  and Traefik's ClusterRole.

## Upgrading

On the Pi, as root. First a backup: the datastore is SQLite
(`/var/lib/rancher/k3s/server/db/state.db`). The Pi has no `sqlite3` CLI, but
Python's backup API gives a consistent copy while k3s keeps writing.

```bash
CUR=$(k3s --version | awk 'NR==1{print $3}')
B=/root/k3s-backup-$CUR-$(date +%Y%m%d); mkdir -p "$B"
python3 - "$B" <<'EOF'
import sqlite3, sys
src = sqlite3.connect("/var/lib/rancher/k3s/server/db/state.db")
dst = sqlite3.connect(sys.argv[1] + "/state.db")
src.backup(dst)
print(dst.execute("pragma integrity_check").fetchone()[0])
EOF
cp -a /var/lib/rancher/k3s/server/token /var/lib/rancher/k3s/server/tls /etc/systemd/system/k3s.service "$B"/
cp -a /etc/rancher/k3s "$B"/etc-rancher-k3s
cp -a /usr/local/bin/k3s "$B"/k3s-$CUR
```

Then the installer with the target version and the **same flags as the
install**: it rewrites the systemd unit from them. `/etc/rancher/k3s/config.yaml`
(serialized image pulls) is left alone.

```bash
curl -sfL https://get.k3s.io | INSTALL_K3S_VERSION=v1.37.3+k3s1 sh -s - --write-kubeconfig-mode 644
```

The API server is down for about a minute; pods keep running. Expect the
controllers that hold a leader lease (the VM operator, Image Updater) to lose it
and restart once. The bundled charts reinstall through `helm-install-*` Jobs,
and Traefik restarts when its chart changes.

## Verifying

- `kubectl get node`: the new version, `Ready`.
- `helm list -n kube-system -a`: every release `deployed`. A `helm-install-*`
  Job that keeps being recreated is a failing chart: read its pod's log.
- `kubectl -n kube-system get svc traefik`: `web` 80/TCP, `websecure` 443/TCP
  and `websecure-http3` 443/UDP. The Deployment args still include `--accesslog`,
  and Traefik's log has no `forbidden`.
- `https://agu.com.ar` answers through Cloudflare, and on the LAN over TCP and
  QUIC (`curl --http3-only --resolve agu.com.ar:443:192.168.0.100`).
- Argo CD: every Application `Synced` and `Healthy`.
- A pod still resolves `.lan` names (k3s rewrites CoreDNS's Deployment, which
  must keep mounting `coredns-custom`, see [pihole.md](pihole.md)):
  `kubectl run dnscheck --rm -i --restart=Never --image=busybox:1.38 -- nslookup lavarropas.lan`.

## Rolling back

Kubernetes doesn't support downgrades. The way back is the backup: stop k3s,
put back `state.db` (deleting `state.db-wal` and `state.db-shm`), the binary and
the unit, then start it. Anything written after the backup is lost. Not
exercised on this cluster.

## Known issues

- **Traefik's image runs ahead of the bundled chart.** `charts/traefik-config`
  pins a newer Traefik than the chart k3s ships for. Charts 40 and 42 were built
  for Traefik 3.7 and drop `configmaps` from Traefik's ClusterRole, which 3.8's
  CRD provider reads; `templates/clusterrole-configmaps.yaml` grants it.
- **Access logs moved in chart 42.** `logs.access` became a top-level
  `accessLog`. The HelmChartConfig sets both through one YAML anchor, and each
  chart ignores the key it doesn't know.
- **k3s 1.37.3's `gateway-api-crd` chart never upgrades.** Its HelmChart sets
  `takeOwnership` (which forces client-side apply) and `forceConflicts`, and
  Helm 4.3 refuses the pair. The `helm-install-gateway-api-crd` Job then retries
  every few seconds, writing a failed release Secret each time
  ([k3s#15101](https://github.com/k3s-io/k3s/issues/15101),
  [helm-controller#367](https://github.com/k3s-io/helm-controller/issues/367)).
  `templates/helmchartconfig-gateway-api-crd.yaml` turns `forceConflicts` off.
  Its `failurePolicy: retry` must stay: a HelmChartConfig defaults to
  `reinstall`, and reinstalling this chart deletes the Gateway API CRDs. Delete
  the file once a k3s release ships klipper-helm#151, then check the Job still
  succeeds.

## History

| Date | k3s | Bundled Traefik chart | Notes |
|---|---|---|---|
| 2026-12-09 | v1.35.5 → v1.35.11 → v1.36.7 → v1.37.3 | 39.0.7 → 40.1.0 → 42.4.1 | ConfigMap RBAC and both access log keys added before the first step; gateway-api-crd loop fixed after the last |
