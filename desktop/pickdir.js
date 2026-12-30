/** 选目录 IPC 的纯逻辑（docs/specs/11_app_sidebar.md §1）：给 main.js 用，也给单测用。 */

/** `MURRE_E2E_PICK_DIR` 注入：未设 → null（走真弹框）；`CANCEL` → 取消；其它 → 当作选中路径 */
function e2ePickDir(raw) {
  if (raw === undefined || raw === null) return null;
  return raw === 'CANCEL' ? { canceled: true } : { canceled: false, path: raw };
}

/** 把 dialog.showOpenDialog 的返回值收敛成 {canceled}/{canceled,path} */
function pickResult(dialogResult) {
  const path = dialogResult && !dialogResult.canceled ? dialogResult.filePaths?.[0] : null;
  return path ? { canceled: false, path } : { canceled: true };
}

module.exports = { e2ePickDir, pickResult };
