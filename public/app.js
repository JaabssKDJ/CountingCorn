(function (window) {
  const SESSION_KEY = 'counting_corn_user_session';

  const getSession = () => {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  };

  const setSession = (userObj) => {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ ...userObj, timestamp: Date.now() }));
  };

  const logout = () => {
    localStorage.removeItem(SESSION_KEY);
    window.location.href = 'index.html';
  };

  const requireAuth = (allowedRoles) => {
    const session = getSession();
    const roles = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles];
    if (!session || !roles.includes(session.role)) window.location.href = 'index.html';
    return session;
  };

  async function api(url, options = {}) {
    const config = { ...options };
    if (config.body && typeof config.body === 'object') {
      config.headers = { 'Content-Type': 'application/json', ...config.headers };
      config.body = JSON.stringify(config.body);
    }
    const res = await fetch(url, config);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  const fetchState = (params = '') => api(`/api/state${params}`);

  const BADGE_CLASSES = {
    Pending: 'badge-yellow',
    Completed: 'badge-green',
    Cancelled: 'badge-red',
    'In Transit': 'badge-blue',
    Processing: 'badge-blue'
  };
  const getBadgeClass = (status) => BADGE_CLASSES[status] || 'bg-slate-100 text-slate-700';

  function showToast(message) {
    const toast = document.getElementById('toast');
    const msgEl = document.getElementById('toast-msg');
    if (!toast || !msgEl) return;
    msgEl.innerText = message;
    toast.classList.remove('hidden');
    setTimeout(() => toast.classList.add('hidden'), 3000);
  }

  function initDualLayerMap(elementId, center = [8.4772, 124.6459], zoom = 13) {
    const street = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' });
    const satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: '&copy; Esri' });
    const map = L.map(elementId, { center, zoom, layers: [street] });
    L.control.layers({ Street: street, Satellite: satellite }).addTo(map);
    return map;
  }

  function renderReceiptHTML(o, { showDriver = false, totalLabel = 'TOTAL' } = {}) {
    return `
      <p><b>Receipt #:</b> ${o.receiptNumber}</p>
      <p><b>Order ID:</b> ${o.orderId}</p>
      ${showDriver ? `<p><b>Assigned Driver:</b> ${o.driverName || 'Unassigned'}</p>` : ''}
      <p><b>Customer:</b> ${o.customerName}</p>
      <p><b>Contact #:</b> ${o.contactNumber || 'N/A'}</p>
      <p><b>Address:</b> ${o.address}</p>
      <p><b>Date:</b> ${new Date(o.createdAt).toLocaleString()}</p>
      <p><b>Status:</b> ${o.status} (${o.paymentStatus})</p>
      ${o.status === 'Cancelled' && o.cancelReason ? `<p class="text-red-600"><b>Cancel Reason:</b> ${o.cancelReason}</p>` : ''}
      <hr class="my-2">
      ${o.items.map(i => `<div class="flex justify-between"><span>${i.name} (${i.qty}kg @ ₱${i.price})</span><span>₱${i.subtotal.toFixed(2)}</span></div>`).join('')}
      <hr class="my-2">
      <div class="flex justify-between font-bold text-sm"><span>${totalLabel}:</span><span>₱${o.totalAmount.toFixed(2)}</span></div>
    `;
  }

  window.CountingCornApp = {
    getSession,
    setSession,
    logout,
    requireAuth,
    api,
    fetchState,
    getBadgeClass,
    showToast,
    initDualLayerMap,
    renderReceiptHTML
  };
})(window);
