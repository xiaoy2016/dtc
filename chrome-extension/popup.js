/** 智客采集助手 · popup：显示连接状态 + 手动触发重连（无令牌——连接即信任） */

const statusEl = document.getElementById('status');
const connectBtn = document.getElementById('connect');

async function refreshStatus() {
  const res = await chrome.runtime.sendMessage({ type: 'popup_status' });
  const { connected } = res ?? {};
  if (connected) {
    statusEl.textContent = '已连接智客客户端';
    statusEl.className = 'status ok';
  } else {
    statusEl.textContent = '未连接（自动重试中，请确认智客客户端已启动）';
    statusEl.className = 'status bad';
  }
}

connectBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'popup_connect' });
  setTimeout(refreshStatus, 400);
});

refreshStatus();
