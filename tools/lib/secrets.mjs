// Pre-import check: flag credential-shaped strings in a packed export before it leaves this machine.
// Reports the file and the kind of match, never the value. Not a guarantee: review what you import.
import fs from 'node:fs';

const PATTERNS = [
  ['Grafana service account token', /\bglsa_[A-Za-z0-9]{32}_[A-Fa-f0-9]{8}\b/],
  ['Grafana Cloud access policy token', /\bglc_[A-Za-z0-9+/=]{32,}/],
  ['Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['OpenAI-style API key', /\bsk-[A-Za-z0-9]{32,}\b/],
  ['AWS access key id', /\b(AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['Private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Bearer header with literal token', /Authorization['"]?\s*[:=]\s*['"`]Bearer\s+[A-Za-z0-9._~+/-]{20,}/],
];

export function scanForSecrets(exportFile) {
  const data = JSON.parse(fs.readFileSync(exportFile, 'utf8'));
  const findings = [];
  for (const [file, text] of Object.entries(data.source.files)) {
    // The scaffold's lockfile carries integrity hashes, not credentials.
    if (file === 'pnpm-lock.yaml') continue;
    for (const [kind, pattern] of PATTERNS) {
      if (pattern.test(text)) findings.push({ file, kind });
    }
  }
  return findings;
}
