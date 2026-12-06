/** 智客采集助手 · popup：显示连接状态 + 保存连接令牌（存 chrome.storage.local） */

const statusEl = document.getElementById('status');
const tokenEl = document.getElementById('token');
const saveBtn = document.getElementById('save');

async function refreshStatus() {
  const res = await chrome.runtime.sendMessage({ type: 'popup_status' });
  const { connected, hasToken } = res ?? {};
  if (connected) {
    statusEl.textContent = '已连接智客客户端';
    statusEl.className = 'status ok';
  } else if (hasToken) {
    statusEl.textContent = '未连接（重试中，请确认智客客户端已启动）';
    statusEl.className = 'status bad';
  } else {
    statusEl.textContent = '未配置令牌';
    statusEl.className = 'status bad';
  }
}

saveBtn.addEventListener('click', async () => {
  const token = tokenEl.value.trim();
  if (!/^[0-9a-f]{64}$/.test(token)) {
    statusEl.textContent = '令牌格式不对：应为 64 位十六进制';
    statusEl.className = 'status bad';
    return;
  }
  await chrome.storage.local.set({ bridgeToken: token });
  await chrome.runtime.sendMessage({ type: 'popup_connect' });
  setTimeout(refreshStatus, 400);
});

refreshStatus();
chrome.storage.local.get('bridgeToken').then(({ bridgeToken }) => {
  if (bridgeToken) tokenEl.value = bridgeToken;
});
