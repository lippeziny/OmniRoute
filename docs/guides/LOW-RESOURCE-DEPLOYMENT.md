---
title: "Low-Resource Deployment"
version: 3.8.55
lastUpdated: 2026-12-16
---

# Low-Resource Deployment

OmniRoute includes a constrained-runtime profile for small containers. It keeps the dashboard, authentication, provider routing, and HTTP API enabled while reducing optional startup work and the SQLite working set.

## 512 MB container profile

Set this environment variable on the service:

```dotenv
OMNIROUTE_LOW_RESOURCE_MODE=1
```

For Docker and the standalone launcher, this automatically lowers the default V8 old-space heap ceiling from 1024 MB to 256 MB. The standard image behavior is unchanged when low-resource mode is off. An explicit `OMNIROUTE_MEMORY_MB` value always takes precedence; do not set it to 1024 on a 512 MB container.

Low-resource mode also:

- skips optional boot subsystems, including the live dashboard WebSocket daemon and embedded-service bootstrap;
- skips startup-only diagnostic scans and defers the model-catalog warmup until the first request;
- skips memory-backend initialization and scheduled file-backup jobs;
- caps the SQLite page cache at 8 MiB, uses file-backed temporary tables, and caps the mmap window at 16 MiB.

The main dashboard and inference/API routes remain enabled. Optional live dashboard updates, embedded services, memory backends, and some background enrichment/maintenance features are unavailable or deferred. SQLite operations that need temporary tables may be slower because they use disk instead of RAM.

## Persistent storage

Attach a persistent volume at `/app/data` and keep `DATA_DIR=/app/data`. The SQLite database, encryption keys, settings, and provider credentials are stored there. Do not rely on the container's ephemeral filesystem for the data directory.

Keep the Docker image's `REQUIRE_API_KEY=true` default unless the deployment is intentionally configured for a different access model.

## Do not disable all background services by default

`OMNIROUTE_DISABLE_BACKGROUND_SERVICES=1` is a stronger switch than low-resource mode. It also disables core maintenance and recovery schedulers, including automatic credential refresh and connection recovery. Prefer `OMNIROUTE_LOW_RESOURCE_MODE=1` on a small instance; use the stronger switch only when those trade-offs are intentional.

## Recommended capacity

512 MiB is a tight limit for a combined Next.js dashboard and AI proxy. The profile is a best-effort configuration for hobby use and light traffic, not a guarantee against out-of-memory termination during large model-catalog requests, large responses, or concurrent inference.

For a more reliable always-on deployment, use at least 1 GiB RAM. Keep `OMNIROUTE_LOW_RESOURCE_MODE=1` enabled if the instance remains CPU/memory constrained, or disable it when the instance has enough headroom to run optional dashboard and background features.
