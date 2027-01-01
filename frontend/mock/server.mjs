#!/usr/bin/env node
/**
 * 前端联调用的 Mock 后端（零依赖）。
 *
 * 目的：在后端（t_2778a101）尚未就绪时，前端也能完整演示「技能/MCP 调用轨迹 + 流式回答」。
 * 契约与 docs/specs/03_data_and_api_contract.md §4 / §5 一致；事件序列照抄 §5.3 的实测形状。
 *
 * 用法（二选一）：
 *   node mock/server.mjs                 # 监听 8000，与真实后端默认端口一致（真实后端未启动时）
 *   PORT=8010 node mock/server.mjs       # 换端口，配合 VITE_PROXY_TARGET=http://127.0.0.1:8010 npm run dev
 */
import { createServer } from 'node:http';

const PORT = Number(process.env.PORT || 8000);
const HEARTBEAT_MS = 15000;
const EVENT_GAP_MS = 60; // §7.1：事件之间 60ms，肉眼可见流式

/* ------------------------------- 内存状态 ------------------------------- */

let sessionSeq = 0;
const sessions = new Map();

/* 项目（docs/requirements/01_product_framework.md §3.7）：真实后端把文档落盘，mock 只放内存 */
let projectSeq = 0;
const projects = new Map([
  ['p_mock0001', {
    id: 'p_mock0001',
    name: '示例项目',
    description: '离线 mock 项目（文档与文件都在内存里）',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    archivedAt: null,
  }],
]);
const docs = new Map(); // key: `${pid}/${name}` → content
const files = new Map(); // key: `${pid}/${path}` → content（文档以外可预览的文本文件）

let skills = [
  {
    name: 'weather-query',
    description: '查询指定城市当天天气。Use when the user asks about weather.',
    enabled: true,
    source: 'builtin',
    files: ['SKILL.md', 'scripts/get.sh'],
    registeredAt: new Date().toISOString(),
  },
  {
    name: 'calculator',
    description: '执行四则运算。Use when the user asks for arithmetic.',
    enabled: false,
    source: 'builtin',
    files: ['SKILL.md'],
    registeredAt: new Date().toISOString(),
  },
];

let mcpServers = [
  {
    name: 'mock-weather',
    transport: 'stdio',
    command: 'python3',
    args: ['/Users/liuxuan/Documents/projects/agent-simple/spike/mock_mcp_server.py'],
    description: '本地天气查询服务（Demo 用）',
    enabled: true,
    exposure: 'direct',
    state: 'connected',
    tools: [{ name: 'get_weather', fullName: 'mcp__mock_weather__get_weather' }],
    error: null,
  },
  {
    name: 'docs-http',
    transport: 'http',
    url: 'https://example.com/mcp',
    description: '远程 HTTP MCP 示例（默认停用）',
    enabled: false,
    exposure: 'direct',
    state: 'disabled',
    tools: [],
    error: null,
  },
];

/* --------------------------------- 工具 --------------------------------- */

const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MCP_NAME_RE = /^[a-z0-9_-]+$/i;

function json(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
  });
  res.end(text);
}

function fail(res, status, code, message, retryable = false) {
  json(res, status, { error: { code, message, retryable } });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* --------------------------------- 会话 --------------------------------- */

function createSession(title, projectId) {
  sessionSeq += 1;
  const id = `s_mock${String(sessionSeq).padStart(4, '0')}`;
  const s = {
    sessionId: id,
    status: 'ready',
    projectId: projectId || 'p_mock0001',
    title: title || 'Web 试用会话',
    createdAt: new Date().toISOString(),
    messageCount: 0,
    // issue #22：最后一条消息预览（与 GET /api/sessions 的 lastMessagePreview 字段同形）
    lastMessagePreview: null,
    // issue #24：置顶时间（ISO）；null = 未置顶
    pinnedAt: null,
    pendingRestart: false,
    model: { provider: 'mock', id: 'mock-model', name: 'Mock Model' },
    pi: { pid: 40000 + sessionSeq, restarts: 0, uptimeSec: 12 },
  };
  sessions.set(id, s);
  return s;
}

function sessionSkills() {
  return skills.filter((s) => s.enabled).map((s) => ({ name: s.name, description: s.description, enabled: true }));
}

function sessionMcp() {
  return mcpServers
    .filter((s) => s.enabled)
    .map((s) => ({ name: s.name, state: s.state, tools: s.tools.map((t) => t.name) }));
}

function sessionView(s) {
  return {
    ...s,
    skills: sessionSkills(),
    mcpServers: sessionMcp(),
    model: s.model,
  };
}

function appliedSessions() {
  return [...sessions.values()].filter((s) => s.status !== 'closed').map((s) => s.sessionId);
}

/* -------------------------------- SSE 问答 -------------------------------- */

function sseHead(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    'Access-Control-Allow-Origin': '*',
  });
}

function frame(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

async function chatSse(res, session, message, requestId) {
  sseHead(res);
  const runId = `run_${Date.now().toString(36)}`;
  const at = new Date().toISOString();
  let seq = 0;
  const next = () => (seq += 1);

  const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
  const wantsSkill = /技能|天气|weather/i.test(message);
  const wantsMcp = /mcp|天气|weather|工具/i.test(message);

  try {
    frame(res, 'session_ready', {
      seq: next(),
      sessionId: session.sessionId,
      model: { provider: session.model.provider, id: session.model.id },
      skills: sessionSkills().map((s) => ({ name: s.name })),
      mcpServers: sessionMcp().map((s) => ({ name: s.name, state: s.state })),
    });
    await sleep(EVENT_GAP_MS);

    frame(res, 'run_started', { seq: next(), runId, requestId, at });
    await sleep(EVENT_GAP_MS);

    if (wantsSkill && skills.some((s) => s.name === 'weather-query' && s.enabled)) {
      frame(res, 'skill_invoked', {
        seq: next(),
        runId,
        skill: { name: 'weather-query', description: '查询指定城市当天天气。Use when the user asks about weather.' },
        via: 'read',
      });
      await sleep(EVENT_GAP_MS);
    }

    if (wantsMcp && mcpServers.some((s) => s.name === 'mock-weather' && s.enabled)) {
      const callId = 'call_mock_1';
      frame(res, 'mcp_call_started', {
        seq: next(),
        runId,
        callId,
        server: 'mock-weather',
        tool: 'get_weather',
        fullName: 'mcp__mock_weather__get_weather',
        args: { city: '北京' },
      });
      await sleep(EVENT_GAP_MS * 2);
      frame(res, 'mcp_call_finished', {
        seq: next(),
        runId,
        callId,
        server: 'mock-weather',
        tool: 'get_weather',
        isError: false,
        durationMs: 37,
        outputText: '{"city": "北京", "temp": 21, "cond": "晴"}',
        structuredContent: { city: '北京', temp: 21, cond: '晴' },
      });
      await sleep(EVENT_GAP_MS);
    }

    const answer = wantsSkill
      ? '北京当前 21℃，晴。数据来自 mock-weather MCP 工具（get_weather）。'
      : '我是运行在 Pi 智能体基座上的演示助手：可以回答问题，并按需调用技能与 MCP 工具。';
    const chunks = answer.match(/.{1,6}/gu) ?? [answer];
    for (const delta of chunks) {
      frame(res, 'text_delta', { seq: next(), runId, delta });
      await sleep(EVENT_GAP_MS);
    }

    frame(res, 'final_answer', {
      seq: next(),
      runId,
      messageId: `msg_${sessionSeq}_${seq}`,
      text: answer,
      stopReason: 'stop',
      usage: { input: 412, output: chunks.length, totalTokens: 412 + chunks.length },
    });
    await sleep(EVENT_GAP_MS);

    session.messageCount += 2;
    // issue #22：模拟后端把最后一条 assistant 消息压成纯文本预览（≤80 字符，超出加 …）
    const flat = String(answer).replace(/\s+/g, ' ').trim();
    session.lastMessagePreview = flat.length > 80 ? flat.slice(0, 80) + '…' : flat;
    frame(res, 'done', { seq: next(), runId, stopReason: 'stop', messageCount: session.messageCount });
  } catch (e) {
    frame(res, 'run_error', { seq: next(), runId, code: 'PI_PROTOCOL_ERROR', message: String(e), retryable: true });
    frame(res, 'done', { seq: next(), runId, stopReason: 'error', messageCount: session.messageCount });
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
}

/* --------------------------------- 路由 --------------------------------- */

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
  const path = url.pathname;
  const method = req.method ?? 'GET';

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    });
    return res.end();
  }

  try {
    /* 健康检查 */
    if (path === '/api/health' && method === 'GET') {
      return json(res, 200, {
        status: 'degraded',
        driver: 'mock',
        pi: { installed: true, version: '1.8.0 (mock)', path: 'mock://server.mjs' },
        model: { provider: 'mock', id: 'mock-model' },
        sessions: { active: sessions.size, busy: 0 },
        skills: { enabled: skills.filter((s) => s.enabled).length, disabled: skills.filter((s) => !s.enabled).length },
        mcp: { servers: mcpServers.length, connected: mcpServers.filter((s) => s.state === 'connected').length },
        auth: { mode: 'local', hmac: false, schema: null, canWrite: true },
      });
    }

    /* 项目 / 文档 / 文件（docs/requirements/01_product_framework.md §3.7）：内存实现，形状与真实后端一致 */
    if (path === '/api/projects') {
      // 归档项目对外不可见（与真实后端一致，issue #21）
      if (method === 'GET') return json(res, 200, { items: [...projects.values()].filter((p) => !p.archivedAt) });
      if (method === 'POST') {
        const body = await readBody(req);
        const name = String(body.name ?? '').trim();
        if (!name || name.length > 60) return fail(res, 400, 'PROJECT_NAME_INVALID', '项目名称必填且 ≤60 字');
        projectSeq += 1;
        const project = {
          id: `p_mock${String(projectSeq + 1).padStart(4, '0')}`,
          name,
          description: String(body.description ?? '').slice(0, 500),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          archivedAt: null,
        };
        projects.set(project.id, project);
        docs.set(`${project.id}/README.md`, `# ${name}\n\n${project.description}\n`);
        return json(res, 201, project);
      }
    }
    const projectMatch = /^\/api\/projects\/([^/]+)$/.exec(path);
    if (projectMatch) {
      const pid = decodeURIComponent(projectMatch[1]);
      const project = projects.get(pid);
      if (!project) return fail(res, 404, 'PROJECT_NOT_FOUND', `项目 ${pid} 不存在`);
      // GET /api/projects/{pid} 单查：归档项目不可见（与列表一致）；PATCH 是归档/恢复入口，必须能读到归档行
      if (project.archivedAt && method !== 'PATCH') {
        return fail(res, 404, 'PROJECT_NOT_FOUND', `项目 ${pid} 不存在`);
      }
      if (method === 'GET') return json(res, 200, project);
      if (method === 'PATCH') {
        const body = await readBody(req);
        if (body.name !== undefined) {
          const name = String(body.name).trim();
          if (!name || name.length > 60) return fail(res, 400, 'PROJECT_NAME_INVALID', '项目名称必填且 ≤60 字');
          project.name = name;
        }
        if (body.description !== undefined) project.description = String(body.description).slice(0, 500);
        if (body.archived !== undefined) {
          // 归档/取消归档（issue #21）：归档不删数据，其下会话与文档保留
          project.archivedAt = body.archived ? new Date().toISOString() : null;
        }
        project.updatedAt = new Date().toISOString();
        return json(res, 200, project);
      }
      if (method === 'DELETE') {
        projects.delete(pid);
        for (const key of [...sessions.keys()]) if (sessions.get(key).projectId === pid) sessions.delete(key);
        for (const key of [...docs.keys()]) if (key.startsWith(`${pid}/`)) docs.delete(key);
        return json(res, 204, null);
      }
    }
    const filesMatch = /^\/api\/projects\/([^/]+)\/(files|file)$/.exec(path);
    if (filesMatch) {
      const pid = decodeURIComponent(filesMatch[1]);
      if (!projects.has(pid)) return fail(res, 404, 'PROJECT_NOT_FOUND', `项目 ${pid} 不存在`);
      const docNodes = [...docs.keys()]
        .filter((k) => k.startsWith(`${pid}/`))
        .map((k) => k.slice(pid.length + 1))
        .sort()
        .map((name) => ({ path: `docs/${name}`, name, kind: 'file', size: Buffer.byteLength(docs.get(`${pid}/${name}`)) }));
      if (filesMatch[2] === 'files') {
        return json(res, 200, {
          items: [
            { path: 'docs', name: 'docs', kind: 'dir', children: docNodes },
            { path: 'AGENTS.md', name: 'AGENTS.md', kind: 'file', size: 120 },
          ],
        });
      }
      const rel = url.searchParams.get('path') ?? '';
      if (!rel || rel.startsWith('/') || rel.split('/').includes('..')) {
        return fail(res, 400, 'PATH_INVALID', '路径不能为空、不能是绝对路径、不能包含 ..');
      }
      const content = rel === 'AGENTS.md'
        ? `# 项目：${projects.get(pid).name}\n\n${projects.get(pid).description}\n`
        : docs.get(`${pid}/${rel}`) ?? files.get(`${pid}/${rel}`);
      if (content === undefined) return fail(res, 404, 'FILE_NOT_FOUND', `文件不存在：${rel}`);
      if (method === 'PUT') {
        const body = await readBody(req);
        if (!rel.endsWith('.md')) return fail(res, 403, 'FILE_NOT_WRITABLE', 'P0 只允许写 .md 文件');
        docs.set(`${pid}/${rel}`, String(body.content ?? ''));
      }
      return json(res, 200, {
        path: rel,
        name: rel.split('/').pop(),
        size: Buffer.byteLength(content),
        isText: true,
        content,
      });
    }
    const docsMatch = /^\/api\/projects\/([^/]+)\/docs(?:\/([^/]+))?$/.exec(path);
    if (docsMatch) {
      const pid = decodeURIComponent(docsMatch[1]);
      if (!projects.has(pid)) return fail(res, 404, 'PROJECT_NOT_FOUND', `项目 ${pid} 不存在`);
      if (!docsMatch[2]) {
        if (method === 'GET') {
          const items = [...docs.keys()]
            .filter((k) => k.startsWith(`${pid}/`))
            .map((k) => ({ name: k.slice(pid.length + 1) }))
            .sort((a, b) => a.name.localeCompare(b.name));
          return json(res, 200, { items });
        }
        if (method === 'POST') {
          const body = await readBody(req);
          let name = String(body.name ?? '').trim();
          if (!name) return fail(res, 400, 'DOC_NAME_INVALID', '文档名不能为空');
          if (!name.toLowerCase().endsWith('.md')) name += '.md';
          if (name.startsWith('.') || name.includes('/') || name.length > 80)
            return fail(res, 400, 'DOC_NAME_INVALID', '文档名不合法');
          if (docs.has(`${pid}/${name}`)) return fail(res, 409, 'DOC_EXISTS', `文档已存在：${name}`);
          docs.set(`${pid}/${name}`, String(body.content ?? ''));
          return json(res, 201, { name });
        }
      } else {
        const name = decodeURIComponent(docsMatch[2]);
        const key = `${pid}/${name}`;
        if (method === 'GET') {
          if (!docs.has(key)) return fail(res, 404, 'DOC_NOT_FOUND', `文档不存在：${name}`);
          return json(res, 200, { name, content: docs.get(key) });
        }
        if (method === 'PUT') {
          if (!docs.has(key)) return fail(res, 404, 'DOC_NOT_FOUND', `文档不存在：${name}`);
          const body = await readBody(req);
          docs.set(key, String(body.content ?? ''));
          return json(res, 200, { name });
        }
        if (method === 'DELETE') {
          if (!docs.has(key)) return fail(res, 404, 'DOC_NOT_FOUND', `文档不存在：${name}`);
          docs.delete(key);
          return json(res, 204, null);
        }
      }
    }

    /* 会话 */
    if (path === '/api/sessions' && method === 'GET') {
      const pid = url.searchParams.get('projectId');
      const q = (url.searchParams.get('q') || '').trim().toLowerCase();
      const items = [...sessions.values()]
        .filter((s) => !pid || s.projectId === pid)
        .filter((s) => !q || String(s.title || '').toLowerCase().includes(q))
        .map((s) => ({ ...s, live: true, runCount: 0 }))
        // issue #24：置顶优先（与后端 list_sessions 排序一致）：置顶在前，组内 pinnedAt desc，其余按 createdAt desc
        .sort((a, b) => {
          const ap = a.pinnedAt ? 0 : 1;
          const bp = b.pinnedAt ? 0 : 1;
          if (ap !== bp) return ap - bp;
          if (ap === 0) return String(b.pinnedAt).localeCompare(String(a.pinnedAt));
          return String(b.createdAt).localeCompare(String(a.createdAt));
        });
      return json(res, 200, { items });
    }
    if (path === '/api/sessions' && method === 'POST') {
      const body = await readBody(req);
      const s = createSession(body.title, body.projectId);
      return json(res, 201, sessionView(s));
    }
    const sessionMatch = /^\/api\/sessions\/([^/]+)(\/reset|\/fork)?$/.exec(path);
    if (sessionMatch) {
      const id = decodeURIComponent(sessionMatch[1]);
      const s = sessions.get(id);
      if (!s) return fail(res, 404, 'SESSION_NOT_FOUND', `会话 ${id} 不存在`);
      if (sessionMatch[2] === '/reset' && method === 'POST') {
        s.messageCount = 0;
        s.lastMessagePreview = null;
        return json(res, 200, { ok: true });
      }
      if (sessionMatch[2] === '/fork' && method === 'POST') {
        // 从历史消息分支（issue #28）：mock 无消息存储，只演示新会话与「源标题 · 分支」命名
        const body = await readBody(req);
        const upToSeq = Number(body.upToSeq ?? 0);
        if (!Number.isInteger(upToSeq) || upToSeq <= 0 || upToSeq > Math.max(s.messageCount, 0)) {
          return fail(res, 400, 'BAD_REQUEST', '分支点必须是 1 到最大消息序号之间的整数');
        }
        const base = String(s.title || '').trim() || '新会话';
        const forked = createSession(`${base} · 分支`.slice(0, 60), s.projectId);
        return json(res, 201, sessionView(forked));
      }
      if (method === 'GET') {
        return json(res, 200, { ...sessionView(s), lastActivityAt: new Date().toISOString() });
      }
      if (method === 'PATCH') {
        const body = await readBody(req);
        // issue #24：title / pinned 都可选（与后端 PATCH /api/sessions/{sid} 同形）
        if (body.title !== undefined) {
          const title = String(body.title ?? '').trim();
          if (!title || title.length > 60) return fail(res, 400, 'BAD_REQUEST', '标题不能为空且长度不能超过 60 字符');
          s.title = title;
        }
        if (body.pinned !== undefined) {
          s.pinnedAt = body.pinned ? new Date().toISOString() : null;
        }
        return json(res, 200, sessionView(s));
      }
      if (method === 'DELETE') {
        sessions.delete(id);
        return json(res, 200, { ok: true });
      }
    }

    /* 技能 */
    if (path === '/api/skills' && method === 'GET') {
      return json(res, 200, { items: skills });
    }
    if (path === '/api/skills' && method === 'POST') {
      const body = await readBody(req);
      const name = String(body.name ?? '');
      if (!NAME_RE.test(name) || name.length > 64)
        return fail(res, 400, 'SKILL_INVALID', 'name 需匹配 ^[a-z0-9]+(?:-[a-z0-9]+)*$ 且 ≤64 字符');
      if (!body.description || String(body.description).length > 1024)
        return fail(res, 400, 'SKILL_INVALID', 'description 必填且 ≤1024 字符');
      if (skills.some((s) => s.name === name)) return fail(res, 409, 'SKILL_EXISTS', `技能 ${name} 已存在`);
      const item = {
        name,
        description: String(body.description),
        enabled: true,
        source: 'registered',
        files: ['SKILL.md', ...(body.files ?? []).map((f) => String(f.path))],
        registeredAt: new Date().toISOString(),
      };
      skills.push(item);
      return json(res, 201, { item, appliedToSessions: appliedSessions(), deferredSessions: [] });
    }
    const skillMatch = /^\/api\/skills\/([^/]+)$/.exec(path);
    if (skillMatch) {
      const name = decodeURIComponent(skillMatch[1]);
      const item = skills.find((s) => s.name === name);
      if (!item) return fail(res, 404, 'SKILL_INVALID', `技能 ${name} 不存在`);
      if (method === 'PATCH') {
        const body = await readBody(req);
        if (typeof body.enabled === 'boolean') item.enabled = body.enabled;
        return json(res, 200, { item, appliedToSessions: appliedSessions(), deferredSessions: [] });
      }
      if (method === 'DELETE') {
        skills = skills.filter((s) => s.name !== name);
        return json(res, 200, { ok: true, appliedToSessions: appliedSessions() });
      }
    }

    /* MCP */
    if (path === '/api/mcp/servers' && method === 'GET') {
      return json(res, 200, { items: mcpServers, errors: [], piNote: null });
    }
    if (path === '/api/mcp/servers' && method === 'POST') {
      const body = await readBody(req);
      const name = String(body.name ?? '');
      if (!MCP_NAME_RE.test(name)) return fail(res, 400, 'MCP_INVALID', 'name 只允许字母/数字/下划线/连字符');
      if (!body.command && !body.url) return fail(res, 400, 'MCP_INVALID', 'stdio 需 command，http 需 url');
      if (mcpServers.some((s) => s.name === name)) return fail(res, 400, 'MCP_INVALID', `Server ${name} 已存在`);
      const item = {
        name,
        transport: body.url ? 'http' : 'stdio',
        command: body.command,
        args: body.args ?? [],
        url: body.url,
        description: body.description ?? '',
        enabled: true,
        exposure: 'direct', // 后端强制（M1）
        state: 'connecting',
        tools: [],
        error: null,
      };
      mcpServers.push(item);
      // 连接是异步的：400ms 后置为 connected
      setTimeout(() => {
        item.state = 'connected';
        item.tools = [{ name: 'demo_tool', fullName: `mcp__${name.replace(/[^a-zA-Z0-9_]/g, '_')}__demo_tool` }];
      }, 400);
      return json(res, 201, { item, appliedToSessions: appliedSessions(), deferredSessions: [] });
    }
    const mcpMatch = /^\/api\/mcp\/servers\/([^/]+)(\/reconnect)?$/.exec(path);
    if (mcpMatch) {
      const name = decodeURIComponent(mcpMatch[1]);
      const item = mcpServers.find((s) => s.name === name);
      if (!item) return fail(res, 404, 'MCP_NOT_FOUND', `Server ${name} 不存在`);
      if (mcpMatch[2] === '/reconnect' && method === 'POST') {
        item.state = 'connecting';
        setTimeout(() => {
          item.state = item.enabled ? 'connected' : 'disabled';
        }, 500);
        return json(res, 200, { ok: true, appliedToSessions: appliedSessions(), deferredSessions: [] });
      }
      if (method === 'PATCH') {
        const body = await readBody(req);
        if (typeof body.enabled === 'boolean') {
          item.enabled = body.enabled;
          item.state = body.enabled ? 'connected' : 'disabled';
        }
        if (body.exposure) item.exposure = String(body.exposure);
        if (body.description !== undefined) item.description = String(body.description);
        return json(res, 200, { item, appliedToSessions: appliedSessions(), deferredSessions: [] });
      }
      if (method === 'DELETE') {
        mcpServers = mcpServers.filter((s) => s.name !== name);
        return json(res, 200, { ok: true, appliedToSessions: appliedSessions() });
      }
    }

    /* 问答 SSE */
    if (path === '/api/chat' && method === 'POST') {
      const body = await readBody(req);
      const s = sessions.get(String(body.sessionId ?? ''));
      if (!s) return fail(res, 404, 'SESSION_NOT_FOUND', `会话 ${body.sessionId} 不存在`);
      if (!body.message) return fail(res, 400, 'INVALID_REQUEST', 'message 不能为空');
      return await chatSse(res, s, String(body.message), String(body.requestId ?? 'r_unknown'));
    }

    return fail(res, 404, 'NOT_FOUND', `未实现的路由 ${method} ${path}`);
  } catch (e) {
    return fail(res, 500, 'PI_PROTOCOL_ERROR', String(e));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[mock] Pi 基座 Mock 后端已启动：http://127.0.0.1:${PORT}/api/health`);
  console.log(`[mock] 前端启动：VITE_PROXY_TARGET=http://127.0.0.1:${PORT} npm run dev`);
});
