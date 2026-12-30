// 日志落盘 + 轮转（docs/specs/10_desktop_packaging.md §5）：打包后没有终端，壳层日志必须落盘。
const fs = require('node:fs');
const path = require('node:path');

/**
 * 单文件 > maxBytes 时轮转：删最旧 → `.log.1`→`.log.2` → `.log`→`.log.1` → 新建。
 * 文件总数最多 keep 个（`.log` / `.log.1` …，default 3）。返回是否发生了轮转。
 */
function rotateIfNeeded(file, { maxBytes = 5 * 1024 * 1024, keep = 3 } = {}) {
  let size;
  try {
    size = fs.statSync(file).size;
  } catch {
    return false; // 文件还不存在
  }
  if (size <= maxBytes) return false;
  fs.rmSync(`${file}.${keep - 1}`, { force: true });
  for (let i = keep - 2; i >= 1; i -= 1) {
    const from = `${file}.${i}`;
    if (fs.existsSync(from)) fs.renameSync(from, `${file}.${i + 1}`);
  }
  fs.renameSync(file, `${file}.1`);
  return true;
}

/** 造一个 `<dir>/<name>` 的写行函数：自动轮转，写失败不抛（日志不能拖垮主进程）。 */
function createLogger(dir, name, { maxBytes, keep } = {}) {
  const file = path.join(dir, name);
  fs.mkdirSync(dir, { recursive: true });
  return (level, msg) => {
    const line = `${new Date().toISOString()} ${level} ${msg}\n`;
    try {
      rotateIfNeeded(file, { maxBytes, keep });
      fs.appendFileSync(file, line);
    } catch {
      // 磁盘满 / 只读：降级到 console，不影响应用
    }
    console.log(`[${name}] ${level} ${msg}`);
  };
}

module.exports = { rotateIfNeeded, createLogger };
