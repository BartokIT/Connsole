import {
  HostFileSystems,
  MacroItem,
  SessionFolder,
  SessionProfile,
  SshTunnel,
  VirtualFileNode,
} from '../types';
import { IS_MACOS } from '../lib/platform';

export const INITIAL_FOLDERS: SessionFolder[] = [
  {
    id: 'fld-prod',
    name: 'Produzione',
    parentId: null,
    colorScheme: 'prod-crimson',
    autoTunnelId: 'tun-pg-prod',
  },
  { id: 'fld-prod-aws', name: 'AWS EU-West', parentId: 'fld-prod' },
  { id: 'fld-prod-db', name: 'Database & Bastion', parentId: 'fld-prod' },
  {
    id: 'fld-stg',
    name: 'Staging',
    parentId: null,
    colorScheme: 'nord',
    autoTunnelId: null,
  },
  { id: 'fld-stg-k8s', name: 'Kubernetes', parentId: 'fld-stg' },
  {
    id: 'fld-local',
    name: IS_MACOS ? 'Shell Locali macOS' : 'Shell Locali Windows',
    parentId: null,
    colorScheme: 'windows-dark',
  },
];

export const INITIAL_SESSIONS: SessionProfile[] = [
  {
    id: 'sess-prod-api',
    name: 'prod-api-eu-01',
    folderId: 'fld-prod-aws',
    protocol: 'ssh',
    host: '10.42.18.24',
    port: 22,
    username: 'deploy',
    authMethod: 'ssh-key',
    keyPath: '~/.ssh/id_ed25519_prod',
    defaultPath: '/home/deploy',
    termType: 'xterm-256color',
    trueColor: true,
    osc52Clipboard: true,
  },
  {
    id: 'sess-prod-db',
    name: 'prod-pg-bastion',
    folderId: 'fld-prod-db',
    protocol: 'ssh',
    host: '10.42.18.90',
    port: 2222,
    username: 'opsadmin',
    authMethod: 'portable-vault',
    defaultPath: '/etc/postgresql',
    termType: 'xterm-256color',
    trueColor: true,
    osc52Clipboard: true,
  },
  {
    id: 'sess-stg-k8s',
    name: 'k8s-ctrl-staging',
    folderId: 'fld-stg-k8s',
    protocol: 'ssh',
    host: '172.20.4.12',
    port: 22,
    username: 'kubeops',
    authMethod: 'agent',
    defaultPath: '/var/www/app',
    termType: 'xterm-256color',
    trueColor: true,
    osc52Clipboard: true,
  },
  ...(IS_MACOS
    ? ([
        {
          id: 'sess-local-zsh',
          name: 'Zsh (macOS)',
          folderId: 'fld-local',
          protocol: 'zsh',
          host: 'localhost',
          port: 0,
          username: 'local',
          authMethod: 'agent',
          defaultPath: '~',
          termType: 'xterm-256color',
          trueColor: true,
          osc52Clipboard: true,
        },
        {
          id: 'sess-local-bash',
          name: 'Bash (macOS)',
          folderId: 'fld-local',
          protocol: 'bash',
          host: 'localhost',
          port: 0,
          username: 'local',
          authMethod: 'agent',
          defaultPath: '~',
          termType: 'xterm-256color',
          trueColor: true,
          osc52Clipboard: true,
        },
      ] as SessionProfile[])
    : ([
        {
          id: 'sess-local-pwsh',
          name: 'PowerShell 7 (ConPTY)',
          folderId: 'fld-local',
          protocol: 'powershell',
          host: 'localhost',
          port: 0,
          username: 'claudio',
          authMethod: 'credential-manager',
          defaultPath: 'C:\\Users\\claudio\\Projects',
          termType: 'xterm-256color',
          trueColor: true,
          osc52Clipboard: true,
        },
        {
          id: 'sess-local-wsl',
          name: 'Ubuntu 24.04 (WSL2)',
          folderId: 'fld-local',
          protocol: 'wsl',
          host: 'wsl.localhost',
          port: 0,
          username: 'claudio',
          authMethod: 'agent',
          defaultPath: '/home/claudio/connsole',
          termType: 'xterm-256color',
          trueColor: true,
          osc52Clipboard: true,
        },
      ] as SessionProfile[])),
];

const createLinuxTree = (hostname: string, username: string): VirtualFileNode => ({
  name: '/',
  type: 'dir',
  permissions: 'drwxr-xr-x',
  size: 4096,
  modified: '2026-12-19 08:14',
  children: [
    {
      name: 'etc',
      type: 'dir',
      permissions: 'drwxr-xr-x',
      size: 4096,
      modified: '2026-12-18 17:40',
      children: [
        {
          name: 'nginx',
          type: 'dir',
          permissions: 'drwxr-xr-x',
          size: 4096,
          modified: '2026-12-18 17:40',
          children: [
            {
              name: 'nginx.conf',
              type: 'file',
              permissions: '-rw-r--r--',
              size: 1482,
              modified: '2026-12-18 17:39',
              content: `# ${hostname} — Configurazione Reverse Proxy Nginx
worker_processes auto;
pid /run/nginx.pid;

events {
    worker_connections 2048;
}

http {
    sendfile on;
    tcp_nopush on;
    keepalive_timeout 65;

    upstream api_backend {
        server 127.0.0.1:8080;
        keepalive 32;
    }

    server {
        listen 443 ssl http2;
        server_name ${hostname}.internal;

        location / {
            proxy_pass http://api_backend;
            proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        }
    }
}`,
            },
            {
              name: 'mime.types',
              type: 'file',
              permissions: '-rw-r--r--',
              size: 5231,
              modified: '2026-11-04 09:20',
              content: `types {\n    text/html html htm;\n    application/json json;\n    application/javascript js;\n}`,
            },
          ],
        },
        {
          name: 'postgresql',
          type: 'dir',
          permissions: 'drwxr-x---',
          size: 4096,
          modified: '2026-12-15 11:02',
          children: [
            {
              name: 'pg_hba.conf',
              type: 'file',
              permissions: '-rw-r-----',
              size: 2140,
              modified: '2026-12-15 11:02',
              content: `# PostgreSQL Client Authentication (${hostname})
# TYPE  DATABASE  USER      ADDRESS         METHOD
local   all       postgres                  peer
host    all       all       127.0.0.1/32    scram-sha-256
host    app_prod  app_rw    10.42.18.0/24   scram-sha-256`,
            },
            {
              name: 'postgresql.conf',
              type: 'file',
              permissions: '-rw-r--r--',
              size: 4820,
              modified: '2026-12-12 08:15',
              content: `listen_addresses = 'localhost'\nport = 5432\nmax_connections = 200\nshared_buffers = 2GB\nwork_mem = 16MB`,
            },
          ],
        },
      ],
    },
    {
      name: 'home',
      type: 'dir',
      permissions: 'drwxr-xr-x',
      size: 4096,
      modified: '2026-12-20 14:10',
      children: [
        {
          name: username,
          type: 'dir',
          permissions: 'drwxr-x---',
          size: 4096,
          modified: '2026-12-20 14:10',
          children: [
            {
              name: 'docker-compose.yml',
              type: 'file',
              permissions: '-rw-r--r--',
              size: 986,
              modified: '2026-12-20 10:15',
              content: `services:
  api:
    image: registry.internal/core-api:2.14.3
    restart: unless-stopped
    ports:
      - "127.0.0.1:8080:8080"
    environment:
      RUST_LOG: info
      OTEL_EXPORTER_OTLP_ENDPOINT: http://10.42.18.5:4317
  redis:
    image: redis:7.4-alpine
    restart: unless-stopped`,
            },
            {
              name: '.tmux.conf',
              type: 'file',
              permissions: '-rw-r--r--',
              size: 642,
              modified: '2026-12-19 18:22',
              content: `# Configurazione tmux ottimizzata per Connsole
set -g default-terminal "tmux-256color"
set -ag terminal-overrides ",xterm-256color:RGB"
set -g mouse on
set -g set-clipboard on
set -g allow-passthrough on
set -g history-limit 50000`,
            },
            {
              name: 'deploy.sh',
              type: 'file',
              permissions: '-rwxr-xr-x',
              size: 418,
              modified: '2026-12-16 09:45',
              content: `#!/usr/bin/env bash
set -euo pipefail
echo "Avvio deploy zero-downtime su ${hostname}..."
docker compose pull && docker compose up -d --remove-orphans
systemctl reload nginx`,
            },
          ],
        },
      ],
    },
    {
      name: 'var',
      type: 'dir',
      permissions: 'drwxr-xr-x',
      size: 4096,
      modified: '2026-12-20 06:00',
      children: [
        {
          name: 'www',
          type: 'dir',
          permissions: 'drwxr-xr-x',
          size: 4096,
          modified: '2026-12-20 06:00',
          children: [
            {
              name: 'app',
              type: 'dir',
              permissions: 'drwxr-xr-x',
              size: 4096,
              modified: '2026-12-20 12:30',
              children: [
                {
                  name: '.env',
                  type: 'file',
                  permissions: '-rw-------',
                  size: 384,
                  modified: '2026-12-20 12:30',
                  content: `APP_ENV=production
BIND_ADDR=127.0.0.1:8080
DATABASE_URL=postgres://app_rw@127.0.0.1:5432/app_prod
REDIS_URL=redis://127.0.0.1:6379/0
LOG_FORMAT=json`,
                },
                {
                  name: 'release-notes.txt',
                  type: 'file',
                  permissions: '-rw-r--r--',
                  size: 512,
                  modified: '2026-12-20 12:28',
                  content: `Release 2.14.3 — ${hostname}
- Ottimizzato pool connessioni PostgreSQL
- Abilitato healthcheck HTTP/2 su /healthz
- Ridotta latenza p99 del 18%`,
                },
              ],
            },
          ],
        },
        {
          name: 'log',
          type: 'dir',
          permissions: 'drwxr-xr-x',
          size: 4096,
          modified: '2026-12-21 04:55',
          children: [
            {
              name: 'nginx-error.log',
              type: 'file',
              permissions: '-rw-r-----',
              size: 3420,
              modified: '2026-12-21 04:55',
              content: `2026/12/21 04:12:08 [notice] 1482#1482: signal process started
2026/12/21 04:38:44 [warn] 1482#1482: upstream response buffered to temporary file
2026/12/21 04:55:01 [notice] 1482#1482: graceful worker reload completed`,
            },
          ],
        },
      ],
    },
  ],
});

export const INITIAL_HOST_FS: HostFileSystems = {
  'sess-prod-api': createLinuxTree('prod-api-eu-01', 'deploy'),
  'sess-prod-db': createLinuxTree('prod-pg-bastion', 'opsadmin'),
  'sess-stg-k8s': createLinuxTree('k8s-ctrl-staging', 'kubeops'),
};

export const INITIAL_TUNNELS: SshTunnel[] = [
  {
    id: 'tun-pg-prod',
    name: 'PostgreSQL Produzione',
    sessionId: 'sess-prod-db',
    type: 'local',
    localPort: 5432,
    remoteHost: '10.42.19.10',
    remotePort: 5432,
    active: true,
    ephemeralPort: 51432,
    transferredKb: 1428,
  },
  {
    id: 'tun-grafana',
    name: 'Grafana Interno Staging',
    sessionId: 'sess-stg-k8s',
    type: 'local',
    localPort: 3001,
    remoteHost: '127.0.0.1',
    remotePort: 3000,
    active: false,
    ephemeralPort: 52301,
    transferredKb: 0,
  },
  {
    id: 'tun-socks',
    name: 'Proxy SOCKS5 VPC AWS',
    sessionId: 'sess-prod-api',
    type: 'dynamic',
    localPort: 1080,
    remoteHost: 'dynamic',
    remotePort: 0,
    active: false,
    ephemeralPort: 51080,
    transferredKb: 0,
  },
];

export const INITIAL_MACROS: MacroItem[] = [
  {
    id: 'mac-health',
    name: 'Controllo Rapido Server',
    description: 'Verifica kernel, spazio disco, memoria e container attivi.',
    commands: ['uname -a', 'df -h', 'free -m', 'docker ps'],
    createdAt: '2026-12-18',
  },
  {
    id: 'mac-nginx',
    name: 'Ispezione Nginx & Log',
    description: 'Sposta in /etc/nginx, verifica stato servizio e controlla log.',
    commands: ['cd /etc/nginx', 'ls -la', 'systemctl status nginx'],
    createdAt: '2026-12-19',
  },
  {
    id: 'mac-tmux-tui',
    name: 'Avvia Sessione tmux',
    description: 'Verifica TERM=xterm-256color e avvia tmux con supporto mouse.',
    commands: ['echo $TERM', 'tmux'],
    createdAt: '2026-12-20',
  },
];
