// Shared utilities

async function api(url, options = {}) {
  const r = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...options.headers },
    ...options
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'เกิดข้อผิดพลาด');
  return data;
}

async function apiForm(url, formData, method = 'POST') {
  const r = await fetch(url, { method, body: formData });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'เกิดข้อผิดพลาด');
  return data;
}

function toast(msg, type = '') {
  const wrap = document.getElementById('toastWrap') || (() => {
    const el = document.createElement('div');
    el.id = 'toastWrap';
    el.className = 'toast-wrap';
    document.body.appendChild(el);
    return el;
  })();
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.textContent = msg;
  wrap.appendChild(t);
  setTimeout(() => t.remove(), 3000);
}

function openModal(id) { document.getElementById(id).classList.add('open'); }
function closeModal(id) { document.getElementById(id).classList.remove('open'); }

function formatDate(dateStr) {
  if (!dateStr) return '-';
  return new Date(dateStr).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatDateTime(dateStr) {
  if (!dateStr) return '-';
  return new Date(dateStr).toLocaleString('th-TH', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

async function logout() {
  await fetch('/api/logout', { method: 'POST' });
  window.location.href = '/';
}

async function loadUserInfo() {
  try {
    const user = await api('/api/me');
    const nameEl = document.getElementById('userName');
    const ptsEl = document.getElementById('userPoints');
    const avatarEl = document.getElementById('userAvatar');
    if (nameEl) nameEl.textContent = user.display_name;
    if (ptsEl) ptsEl.textContent = user.points.toLocaleString();
    if (avatarEl) {
      avatarEl.style.background = user.avatar_color;
      avatarEl.textContent = user.display_name.charAt(0);
    }
    return user;
  } catch {
    window.location.href = '/';
  }
}

// Confirm dialog
function confirm2(msg) {
  return new Promise(resolve => {
    const div = document.createElement('div');
    div.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;';
    div.innerHTML = `<div style="background:white;border-radius:18px;padding:28px 32px;max-width:360px;width:100%;text-align:center;box-shadow:0 8px 40px rgba(0,0,0,0.2);">
      <div style="font-size:2rem;margin-bottom:12px;">⚠️</div>
      <div style="font-size:1rem;font-weight:600;margin-bottom:20px;line-height:1.6;">${msg}</div>
      <div style="display:flex;gap:10px;justify-content:center;">
        <button id="c2yes" style="padding:10px 24px;background:#7c6fc4;color:white;border:none;border-radius:10px;font-size:0.95rem;font-weight:700;cursor:pointer;font-family:inherit;">ยืนยัน</button>
        <button id="c2no" style="padding:10px 24px;background:#eee;color:#555;border:none;border-radius:10px;font-size:0.95rem;font-weight:700;cursor:pointer;font-family:inherit;">ยกเลิก</button>
      </div>
    </div>`;
    document.body.appendChild(div);
    div.querySelector('#c2yes').onclick = () => { div.remove(); resolve(true); };
    div.querySelector('#c2no').onclick = () => { div.remove(); resolve(false); };
  });
}
