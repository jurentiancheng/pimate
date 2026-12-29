# Murre Desktop（Electron 壳）

启动 FastAPI sidecar（`AUTH_MODE=local`，只绑 `127.0.0.1` 随机端口），等 stdout 一行
`MURRE_READY {"port":N}` 后打开窗口，preload 注入 `window.murre.apiBase`。

## 运行

```bash
npm --prefix desktop install
npm --prefix desktop start          # 加载 frontend/dist（app://）
MURRE_DEV_URL=http://127.0.0.1:5173 npm --prefix desktop start   # 接 vite dev
npm --prefix desktop test           # 握手/路径/退出逻辑自检（无需 electron）
```

sidecar 查找顺序：`MURRE_SIDECAR` → `backend/.venv/bin/murre-server` → `dist/murre-server` →
`python3 -m app.server --port 0`（cwd=`backend`）。

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `MURRE_WORKSPACE` | `default` | 工作区 id；数据目录 `<userData>/workspaces/<ws>/{db/app.db,runtime}` |
| `MURRE_DB` / `PI_RUNTIME_DIR` | 由工作区推导 | 壳层覆盖传入 sidecar |
| `MURRE_DEV_URL` | 空 | 非空时加载该 URL（如 vite dev），否则加载打包 `frontend/dist` |
| `MURRE_SIDECAR` | 空 | 指定 sidecar 可执行文件 |

切换工作区：`window.murre.switchWorkspace(id)`（IPC `murre:switch-workspace`）或菜单「工作区 → 重启 sidecar」。
退出：`will-quit` 先 SIGTERM，5s 后 SIGKILL；sidecar stdin 始终打开，父进程死则 EOF 自杀。

## 打包 sidecar

```bash
bash scripts/build_sidecar.sh   # 需先 pip install pyinstaller，输出 dist/murre-server
```

## 现状（docs/specs/02_architecture.md v1.2）

- **单工作区**：一次只挂一个 `<userData>/workspaces/<ws>/`；壳层仍注入 `MURRE_WORKSPACE`，但**后端当前不读**该变量（多工作区模型排 M2，docs/specs/02_architecture.md §5.2）。
- 本期验收按**进程级 sidecar** 走：`npm --prefix desktop test` + `python -m app.server --port 0` 探针；**不要求** Electron GUI 冒烟与 `electron-builder` 产物（M2）。

