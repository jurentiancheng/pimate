// 诊断包（docs/specs/10_desktop_packaging.md §6）：meta.json + health.json + logs/*，**不含任何配置文件**。
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const stampOf = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

/**
 * 生成 <userData>/diagnostics/murre-diag-<YYYYMMDD-HHmmss>.tar.gz 并返回路径。
 * 只收 meta.json / health.json / logs/{main,sidecar}.log*：Key、MCP 配置、用户数据一律不进包。
 */
function exportDiagnostics({ userData, meta, health, now = new Date() }) {
  const diagDir = path.join(userData, 'diagnostics');
  const out = path.join(diagDir, `murre-diag-${stampOf(now)}.tar.gz`);
  const stage = path.join(diagDir, `.stage-${process.pid}-${Date.now()}`);
  fs.mkdirSync(path.join(stage, 'logs'), { recursive: true });
  try {
    fs.writeFileSync(path.join(stage, 'meta.json'), JSON.stringify(meta, null, 2));
    fs.writeFileSync(path.join(stage, 'health.json'), JSON.stringify(health ?? {}, null, 2));
    const logsDir = path.join(userData, 'logs');
    for (const name of fs.existsSync(logsDir) ? fs.readdirSync(logsDir) : []) {
      if (/^(main|sidecar)\.log(\.\d+)?$/.test(name)) {
        fs.copyFileSync(path.join(logsDir, name), path.join(stage, 'logs', name));
      }
    }
    // 用系统 tar，不引依赖
    execFileSync('/usr/bin/tar', ['-czf', out, '-C', stage, 'meta.json', 'health.json', 'logs']);
    return out;
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

module.exports = { exportDiagnostics, stampOf };
