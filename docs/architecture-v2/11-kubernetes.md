# 11 — Kubernetes Deployment

Scope: deploy the **v2 hub** on k8s. Devices stay on the home/IoT LAN (they are ESP32s, not pods). Supersedes the compose file in [08 §3.1](08-security-deployment-observability.md) when k8s is the target. Decision **D23**.

## 1. What changes vs compose

| Concern | Compose | k8s | Consequence |
|---------|---------|-----|-------------|
| Replicas | 1 | **Exactly 1** | SQLite single writer + in-memory per-tank runtime state + one WS per tank. A 2nd replica would double-connect devices (4-client cap) and corrupt state. Not HA; devices are autonomous so hub downtime is tolerable |
| Workload kind | container | `StatefulSet` (replicas 1) | Stable PVC binding, no overlapping pods on rollout (default `RollingUpdate` on 1 replica terminates old first) |
| Storage | bind mount | RWO PVC | Block storage (local-path, Longhorn, EBS-like). **Not NFS/SMB**: SQLite WAL needs real POSIX locks |
| mDNS discovery | host network | **Does not work in pod network** | Use static `address` per tank (D-registry already supports it). Optional `hostNetwork` mode below |
| Device → hub reachability | LAN IP:8080 | Needs stable external address | `LoadBalancer` (MetalLB) or `NodePort`. Used by enrollment (`POST /enroll`) and OTA image download (`/fw/...`). Set `TANKCTL_HUB_URL` to it |
| Hub → device reachability | LAN | Pod egress must route to IoT subnet | Works on on-prem clusters (node SNAT). **Cloud-hosted cluster cannot reach a home LAN** — requires a tunnel (see §6) |
| TLS | reverse proxy | Ingress + cert-manager | Browser traffic only; device traffic stays plain HTTP on LAN |
| Secrets | docker secret | `Secret` | Mount as file; `TANKCTL_SECRET_KEY_FILE` |
| Backup | cron in container | hub's own daily backup + `VolumeSnapshot` | See §5 |

## 2. Manifests (kustomize base)

```
deploy/k8s/
  kustomization.yaml
  namespace.yaml
  secret.example.yaml        # not applied; create real one out of band
  statefulset.yaml
  service.yaml               # ClusterIP (UI/API) + LoadBalancer (device-facing)
  ingress.yaml
  networkpolicy.yaml
  snapshot-cronjob.yaml      # optional
  servicemonitor.yaml        # optional (prometheus-operator)
```

### namespace + secret
```yaml
apiVersion: v1
kind: Namespace
metadata: { name: tankctl }
---
# create with: kubectl -n tankctl create secret generic tankctl-secrets \
#   --from-literal=secret_key="$(openssl rand -base64 32)" \
#   --from-literal=admin_password='<bootstrap pw>'
```

### statefulset.yaml
```yaml
apiVersion: apps/v1
kind: StatefulSet
metadata: { name: tankctl-hub, namespace: tankctl }
spec:
  serviceName: tankctl-hub
  replicas: 1                      # MUST stay 1 (SQLite + 1 WS/tank)
  selector: { matchLabels: { app: tankctl-hub } }
  template:
    metadata: { labels: { app: tankctl-hub } }
    spec:
      terminationGracePeriodSeconds: 30     # flush sample queue, close WS cleanly
      securityContext:
        runAsNonRoot: true
        runAsUser: 10001
        fsGroup: 10001
        seccompProfile: { type: RuntimeDefault }
      containers:
        - name: hub
          image: ghcr.io/<owner>/tankctl-hub:1.0.0     # pin tag/digest
          ports: [ { name: http, containerPort: 8080 } ]
          env:
            - { name: TANKCTL_DATA_DIR, value: /data }
            - { name: TANKCTL_TZ, value: Asia/Kolkata }
            - { name: TANKCTL_HUB_URL, value: "http://192.168.1.50:8080" }   # LB IP devices can reach
            - { name: TANKCTL_SECRET_KEY_FILE, value: /secrets/secret_key }
            - name: TANKCTL_ADMIN_PASSWORD
              valueFrom: { secretKeyRef: { name: tankctl-secrets, key: admin_password, optional: true } }
          volumeMounts:
            - { name: data, mountPath: /data }
            - { name: secrets, mountPath: /secrets, readOnly: true }
          securityContext:
            allowPrivilegeEscalation: false
            readOnlyRootFilesystem: true
            capabilities: { drop: [ALL] }
          resources:
            requests: { cpu: 100m, memory: 128Mi }
            limits:   { memory: 512Mi }       # no CPU limit: avoids throttling the asyncio loop
          startupProbe:   { httpGet: { path: /healthz, port: http }, failureThreshold: 30, periodSeconds: 2 }   # migrations
          readinessProbe: { httpGet: { path: /healthz, port: http }, periodSeconds: 10 }
          livenessProbe:  { httpGet: { path: /healthz, port: http }, periodSeconds: 20, failureThreshold: 3 }
      volumes:
        - name: secrets
          secret: { secretName: tankctl-secrets, items: [ { key: secret_key, path: secret_key } ] }
  volumeClaimTemplates:
    - metadata: { name: data }
      spec:
        accessModes: [ReadWriteOnce]
        storageClassName: <block-class>
        resources: { requests: { storage: 5Gi } }     # 20 tanks ≈ 300 MB over years (06 §5.4) + backups
```

`readOnlyRootFilesystem` needs `/tmp` writable if any lib uses it: add `emptyDir` at `/tmp`.

### service.yaml
```yaml
apiVersion: v1
kind: Service            # in-cluster + ingress backend
metadata: { name: tankctl-hub, namespace: tankctl }
spec:
  selector: { app: tankctl-hub }
  ports: [ { name: http, port: 8080, targetPort: http } ]
---
apiVersion: v1
kind: Service            # device-facing: enroll + OTA download
metadata:
  name: tankctl-hub-devices
  namespace: tankctl
  annotations: { metallb.universe.tf/loadBalancerIPs: 192.168.1.50 }
spec:
  type: LoadBalancer
  externalTrafficPolicy: Local     # preserve device source IP for logs/rate limits
  selector: { app: tankctl-hub }
  ports: [ { name: http, port: 8080, targetPort: http } ]
```
Expose **only** `/api/v1/enroll` and `/fw/*` to devices: enforce at the Ingress/proxy or via NetworkPolicy + a tiny path allow-list in the hub (`DEVICE_FACING_ONLY` listener on a second port 8081 is the cleaner option — roadmap; v1 relies on auth for everything else).

### ingress.yaml (browser traffic)
```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: tankctl-hub
  namespace: tankctl
  annotations:
    cert-manager.io/cluster-issuer: <issuer>
    nginx.ingress.kubernetes.io/proxy-read-timeout: "3600"    # /ws must not be cut at 60 s
    nginx.ingress.kubernetes.io/proxy-send-timeout: "3600"
    nginx.ingress.kubernetes.io/proxy-body-size: "8m"          # firmware upload (≈1.3 MB image)
spec:
  ingressClassName: nginx
  tls: [ { hosts: [tankctl.example.lan], secretName: tankctl-tls } ]
  rules:
    - host: tankctl.example.lan
      http: { paths: [ { path: /, pathType: Prefix, backend: { service: { name: tankctl-hub, port: { name: http } } } } ] }
```
Hub sets `Secure` cookies when `X-Forwarded-Proto: https`; configure `--forwarded-allow-ips` for the ingress CIDR.

### networkpolicy.yaml
```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: { name: tankctl-hub, namespace: tankctl }
spec:
  podSelector: { matchLabels: { app: tankctl-hub } }
  policyTypes: [Ingress, Egress]
  ingress:
    - from: [ { namespaceSelector: { matchLabels: { kubernetes.io/metadata.name: ingress-nginx } } } ]
      ports: [ { port: 8080 } ]
    - from: [ { ipBlock: { cidr: 192.168.20.0/24 } } ]     # IoT VLAN → enroll/OTA via LB
      ports: [ { port: 8080 } ]
  egress:
    - to: [ { ipBlock: { cidr: 192.168.20.0/24 } } ]       # tanks: 80/tcp
      ports: [ { port: 80 } ]
    - to: [ { namespaceSelector: {}, podSelector: { matchLabels: { k8s-app: kube-dns } } } ]
      ports: [ { port: 53, protocol: UDP }, { port: 53, protocol: TCP } ]
    - to: [ { ipBlock: { cidr: 0.0.0.0/0, except: [10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16] } } ]
      ports: [ { port: 443 } ]                              # ntfy.sh (drop if self-hosted ntfy)
```
`externalTrafficPolicy: Local` plus `ipBlock` ingress rules only work if your CNI sees the real source IP; test it.

## 3. Discovery without mDNS

Default: every tank registered with a static `address` (DHCP reservation recommended). Hub also resolves `tankctl-<id>.local` only if running with mDNS available.

Optional `hostNetwork` variant (pins hub to one node on the IoT-reachable L2, restores mDNS):
```yaml
spec.template.spec:
  hostNetwork: true
  dnsPolicy: ClusterFirstWithHostNet
  nodeSelector: { tankctl/iot-lan: "true" }
```
Costs: port 8080 bound on the node, NetworkPolicy ignored, node affinity becomes a SPOF. Prefer static addresses.

## 4. Rollout and operations

- Upgrade: bump image tag, `kubectl apply -k`. StatefulSet stops old pod, starts new; hub pre-migration backup runs automatically (08 §3.4); devices keep running and resync (06 §3). Expect ~10–30 s of "hub reconnecting".
- No `PodDisruptionBudget` (single replica; a PDB would block node drains). Accept downtime on drain.
- Node loss with RWO block volume: pod reschedules once the volume detaches (minutes). Local-path volumes pin the pod to that node.
- `kubectl -n tankctl logs sts/tankctl-hub` for JSON logs; metrics at `/metrics`.
- Prometheus: `ServiceMonitor` on port `http`, path `/metrics`, bearer from a Secret (or `TANKCTL_METRICS_OPEN=true` + NetworkPolicy to the monitoring namespace).
- Resource note: memory limit 512 Mi > 150 MB target (06/01 §8); 500 simulated tanks (`hub/dev_load.py`) took 85 MB, under 150 MB at the peak; OOM → restart is safe (state rebuilt from DB + device resync).

## 5. Backup / restore on k8s

1. Hub writes daily online SQLite backups to `/data/backups` (same PVC — protects against corruption, not volume loss).
2. Volume loss protection: `VolumeSnapshot` CronJob (CSI snapshots) or Litestream-style replication to object storage. Minimal snapshot job:
```yaml
apiVersion: snapshot.storage.k8s.io/v1
kind: VolumeSnapshot
metadata: { name: hub-data-<date>, namespace: tankctl }
spec: { volumeSnapshotClassName: <class>, source: { persistentVolumeClaimName: data-tankctl-hub-0 } }
```
   (Create via CronJob with a ServiceAccount allowed to `create volumesnapshots`; keep 14.)
3. Restore: scale to 0, restore PVC from snapshot, scale to 1. Total loss: new PVC + "adopt" flow (08 §3.5).

## 6. Where can the cluster live?

**Decided: on-prem, nodes routed to the IoT VLAN.** No tunnel needed; ignore the cloud rows. Only requirement: node IPs/pod egress can reach tanks on `80/tcp`, and tanks can reach the LB IP on `8080/tcp` (verify per §8 item 5). MetalLB (L2 mode) on the same L2 as the IoT VLAN is the simplest LB.

| Topology | Works? | Notes |
|----------|--------|-------|
| On-prem/home cluster, same routed network as IoT VLAN | ✅ | Default design |
| Cloud cluster, devices at home | ⚠️ only with tunnel | Hub must open connections *into* the LAN. Options: WireGuard/Tailscale subnet router on the home LAN + Tailscale operator (egress proxy) or a WireGuard sidecar in the hub pod; hub pod then reaches `192.168.20.0/24` through the tunnel. Device→hub URLs (`TANKCTL_HUB_URL`) must be reachable *from the LAN* (tunnel address or public LB) |
| Multi-site tanks | ⚠️ | One hub per site is simpler (single-writer design), or a tunnel mesh |

Because devices are autonomous, tunnel outages only cause offline alerts and later backfill (≤ 24 h).

## 7. Things that deliberately don't change
- Hub stays a single process; no leader election, no sharding, no external DB. If HA is ever needed: that means a different hub (Postgres + per-tank lease), out of scope.
- Devices never talk to the Kubernetes API or service DNS; hub URL is a plain IP/hostname.
- Safety does not depend on anything in the cluster.

## 8. Checklist
1. Static IPs/DHCP reservations for tanks; register with `address`.
2. LoadBalancer IP reserved; `TANKCTL_HUB_URL` set to it.
3. Block-storage StorageClass (not NFS); snapshot class installed.
4. Ingress WS timeout ≥ 1 h; body size ≥ 8 MB.
5. NetworkPolicy CIDRs adjusted; verify hub→tank:80 and tank→LB:8080 with `kubectl exec`/curl from a tank.
6. Secret created out of band; `secret_key` backed up separately from snapshots (without it, tokens/targets can't be decrypted).
7. Replicas pinned to 1 (add a Kyverno/OPA rule or a comment-guard in the chart if multiple admins).
