/**
 * 「离开前确认」全局登记（docs/design/04_ui_ux_design.md §8 H11）：
 * DocsPage 有未保存修改时注册，侧栏「+ 新会话」与 tabs 跳转前先问一句。
 * 单页应用只有一个编辑中的文档，用模块级引用即可，不必穿过路由传参。
 */
let guard: (() => boolean) | null = null;

export function setLeaveGuard(fn: (() => boolean) | null): void {
  guard = fn;
}

/** 返回 true = 可以离开（无登记或用户确认） */
export function confirmLeave(): boolean {
  return !guard || guard();
}
