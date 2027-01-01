import { AiAgentMessage, AiAgentProvider, LocalMcpState } from '../types';
import { IS_MACOS } from '../lib/platform';

const CMD_USER_LOCAL_NPM_BOOTSTRAP =
  '(if not exist "%LOCALAPPDATA%\\Connsole\\node\\node-v22.14.0-win-x64\\npm.cmd" (echo [Connsole] Download Node.js LTS portabile... & mkdir "%LOCALAPPDATA%\\Connsole\\node" "%LOCALAPPDATA%\\Connsole\\npm" 2>nul & curl.exe -fSL "https://nodejs.org/dist/v22.14.0/node-v22.14.0-win-x64.zip" -o "%TEMP%\\node-lts.zip" & tar.exe -xf "%TEMP%\\node-lts.zip" -C "%LOCALAPPDATA%\\Connsole\\node")) & set "PATH=%LOCALAPPDATA%\\Connsole\\node\\node-v22.14.0-win-x64;%LOCALAPPDATA%\\Connsole\\npm;%PATH%" & echo [Connsole] Configurazione prefix npm locale... & call "%LOCALAPPDATA%\\Connsole\\node\\node-v22.14.0-win-x64\\npm.cmd" config set prefix "%LOCALAPPDATA%\\Connsole\\npm" & echo [Connsole] Installazione CLI in corso... & call "%LOCALAPPDATA%\\Connsole\\node\\node-v22.14.0-win-x64\\npm.cmd" install -g ';

const npmInstallCmd = (pkgs: string) =>
  IS_MACOS
    ? `npm install -g ${pkgs} && echo "[Connsole] Completato! Clicca Refresh nella scheda AI."`
    : `${CMD_USER_LOCAL_NPM_BOOTSTRAP}${pkgs} & echo [Connsole] Completato! Clicca Refresh nella scheda AI.`;

export const DEFAULT_AI_AGENTS: AiAgentProvider[] = [
  {
    id: 'antigravity',
    name: 'Antigravity CLI',
    vendor: 'Google',
    command: 'agy',
    args: ['acp'],
    installCommand: IS_MACOS
      ? 'curl -fsSL https://antigravity.google/cli/install.sh | sh && echo "[Connsole] Completato! Clicca Refresh nella scheda AI."'
      : 'curl.exe -fsSL https://antigravity.google/cli/install.cmd -o "%TEMP%\\agy-install.cmd" && call "%TEMP%\\agy-install.cmd" && del "%TEMP%\\agy-install.cmd" & echo [Connsole] Completato! Clicca Refresh nella scheda AI.',
    protocolLabel: 'ACP nativo (stdio)',
    nativeAcp: true,
    detectedOnHost: true,
    version: '1.6.2',
    description: 'Server ACP nativo locale con supporto plan, diff e approvazioni interattive.',
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    vendor: 'Anthropic',
    command: 'claude-acp',
    args: [],
    installCommand: npmInstallCmd('@anthropic-ai/claude-code @agentclientprotocol/claude-agent-acp'),
    protocolLabel: 'ACP adapter · stream-json',
    nativeAcp: false,
    detectedOnHost: true,
    version: '2.1.x',
    description: 'Agente locale tramite @agentclientprotocol/claude-agent-acp o stream-json.',
  },
  {
    id: 'codex',
    name: 'Codex CLI',
    vendor: 'OpenAI',
    command: 'codex-acp',
    args: [],
    installCommand: npmInstallCmd('@openai/codex @zed-industries/codex-acp'),
    protocolLabel: 'ACP adapter · app-server',
    nativeAcp: false,
    detectedOnHost: true,
    version: '0.45.x',
    description: 'Esecuzione locale via codex-acp oppure codex app-server JSON-RPC 2.0.',
  },
  {
    id: 'gemini-cli',
    name: 'Gemini CLI',
    vendor: 'Google',
    command: 'gemini',
    args: ['--acp'],
    installCommand: npmInstallCmd('@google/gemini-cli'),
    protocolLabel: 'ACP nativo (stdio)',
    nativeAcp: true,
    detectedOnHost: true,
    version: '0.19.x',
    description: 'Client CLI nativamente compatibile ACP con integrazione MCP diretta.',
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    vendor: 'Open Source',
    command: 'opencode',
    args: ['acp'],
    installCommand: npmInstallCmd('opencode-ai'),
    protocolLabel: 'ACP nativo (multi-modello)',
    nativeAcp: true,
    detectedOnHost: false,
    description: 'Supporta API cloud e modelli locali (Ollama/vLLM) via ACP.',
  },
  {
    id: 'goose',
    name: 'Goose',
    vendor: 'Block / OSS',
    command: 'goose',
    args: ['acp'],
    installCommand: IS_MACOS
      ? 'brew install block-goose-cli && echo "[Connsole] Completato! Clicca Refresh nella scheda AI."'
      : 'winget install --id Block.Goose --scope user -e',
    protocolLabel: 'ACP nativo + MCP',
    nativeAcp: true,
    detectedOnHost: false,
    description: 'Agente open-source orientato a workflow locali e tool MCP.',
  },
];

export const INITIAL_LOCAL_MCP_STATE: LocalMcpState = {
  enabled: true,
  port: 47921,
  transport: 'loopback-http',
  authTokenPreview: 'cn_mcp_9f3a••••7c1e',
  permissions: {
    listOpenTabs: true,
    readTerminalBuffer: true,
    readSftpFile: false,
    proposeTerminalCommand: true,
  },
  totalCalls: 2,
};

export function createInitialAgentMessages(
  provider: AiAgentProvider,
  hostCwd: string,
  mcpEnabled: boolean
): AiAgentMessage[] {
  return [
    {
      id: `ai-sys-${Date.now()}`,
      role: 'system',
      timestamp: 'Adesso',
      text: `Sessione ACP locale avviata sull'host Windows (${provider.command}${
        provider.args.length ? ` ${provider.args.join(' ')}` : ''
      }) · Directory: ${hostCwd} · Bridge MCP Connsole: ${
        mcpEnabled ? 'connesso' : 'disattivo'
      }.`,
    },
  ];
}
