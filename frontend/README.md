# 前端（React 18 + Vite 5 + TypeScript）

Murre 控制台。页面与交互设计见 [`../docs/design/04_ui_ux_design.md`](../docs/design/04_ui_ux_design.md)；接口契约见 [`../docs/specs/03_data_and_api_contract.md`](../docs/specs/03_data_and_api_contract.md)；身份入口见 `../docs/specs/05_security_and_identity.md`。

## 启动

```bash
cd frontend
npm install
cp .env.example .env        # VITE_PROXY_TARGET 默认 http://127.0.0.1:8000
npm run dev                 # → http://127.0.0.1:5173/?uid=alice
```

| 变量 | 默认 | 作用 |
|---|---|---|
| `VITE_PROXY_TARGET` | `http://127.0.0.1:8000` | dev server 把 `/api` 反代到此地址（同源、SSE 不缓冲） |
| `VITE_API_BASE` | 空 | 非空时直接请求该绝对地址（前后端分离部署） |
| `VITE_PORT` | `5173` | dev server 端口 |

`VITE_*` 在构建时注入，改了要重启 dev server。

## 路由

| 路由 | 页面 | 说明 |
|---|---|---|
| `/` | — | 重定向 `/projects` |
| `/projects` | `ProjectsPage` | 项目卡片：新建 / 重命名 / 删除 / 进入 |
| `/projects/:pid/chat/:sid?` | `ChatPage` | 会话：消息流 + 调用轨迹；侧栏是该项目的会话列表 |
| `/projects/:pid/docs/:did?` | `DocsPage` | 文档（Markdown）：列表 + 编辑 / 预览 |
| `/projects/:pid/files` | `FilesPage` | 项目文件树（只读）+ 预览；`?path=` 选中 |
| `/settings` | `SettingsPage` | 实例级：技能 / MCP / 实例信息（`auth.canWrite=false` 时写按钮禁用） |
| `*` | `NotFoundPage` | 404 + 返回项目列表 |

## 目录

```
frontend/
├── mock/server.mjs          # 零依赖 Mock 后端（形状与 03 一致，仅联调用；npm run mock）
├── src/
│   ├── identity.ts          # 地址栏 ?uid= → sessionStorage → X-User-Id（纯函数 + 注入）
│   ├── api.ts               # REST + SSE 客户端（统一注入 X-User-Id；401/403 全局钩子）
│   ├── format.ts / types.ts # 时间/校验/错误码文案；契约类型
│   ├── App.tsx              # shell：侧栏（身份/项目/会话/导航）+ 横幅 + 路由
│   ├── components/          # ui.tsx（Badge/Toggle/Modal/Field/Notice…）、ProjectLayout、ProjectTabs
│   └── pages/               # Projects / Chat / Docs / Files / Settings / NotFound
└── src/styles.css           # 手写 CSS（零 UI 库）
```

## 校验与构建

```bash
npm run typecheck
npm run build
npm run test:identity      # node --experimental-strip-types --test src/identity.test.ts（5 例）
npm run test:format        # 文档名校验（2 例）
npm run mock               # 无后端联调：http://127.0.0.1:8000 的 /api/* + SSE
```

`identity.ts` 的读 uid、校验、写 storage、去地址栏参数都是注入依赖的纯函数（不读 `window`），所以能在 node 下直接跑测试；新增同类逻辑沿用这个写法。
