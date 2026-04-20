const adminKeyInput = document.getElementById('adminKey');
const saveAdminKeyBtn = document.getElementById('saveAdminKeyBtn');
const createLinkForm = document.getElementById('createLinkForm');
const createResult = document.getElementById('createResult');
const filtersForm = document.getElementById('filtersForm');
const reloadLinksBtn = document.getElementById('reloadLinksBtn');
const linksTableBody = document.getElementById('linksTableBody');
const clicksTableBody = document.getElementById('clicksTableBody');
const clicksTitleHint = document.getElementById('clicksTitleHint');

const statTotalLinks = document.getElementById('statTotalLinks');
const statActiveLinks = document.getElementById('statActiveLinks');
const statInactiveLinks = document.getElementById('statInactiveLinks');
const statTotalClicks = document.getElementById('statTotalClicks');
const statTodayClicks = document.getElementById('statTodayClicks');

adminKeyInput.value = localStorage.getItem('adminKey') || '';

saveAdminKeyBtn.addEventListener('click', () => {
  localStorage.setItem('adminKey', adminKeyInput.value.trim());
  alert('Chave salva no navegador.');
  loadSummary();
  loadLinks();
});

function getAdminKey() {
  return adminKeyInput.value.trim();
}

async function apiFetch(url, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...options.headers,
  };

  const adminKey = getAdminKey();
  if (adminKey) headers['x-admin-key'] = adminKey;

  const response = await fetch(url, { ...options, headers });
  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json') ? await response.json() : await response.text();

  if (!response.ok) {
    const message = payload?.error || payload?.message || String(payload);
    throw new Error(message);
  }

  return payload;
}

function formatDate(value) {
  if (!value) return '-';
  return new Date(value).toLocaleString('pt-BR');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

async function loadSummary() {
  try {
    const response = await apiFetch('/stats/summary');
    const data = response.data;
    statTotalLinks.textContent = data.total_links;
    statActiveLinks.textContent = data.active_links;
    statInactiveLinks.textContent = data.inactive_links;
    statTotalClicks.textContent = data.total_clicks;
    statTodayClicks.textContent = data.today_clicks;
  } catch (error) {
    console.error(error);
  }
}

function currentFilterParams() {
  const params = new URLSearchParams();
  const formData = new FormData(filtersForm);
  for (const [key, value] of formData.entries()) {
    if (String(value).trim()) params.append(key, value);
  }
  return params.toString();
}

async function loadLinks() {
  try {
    linksTableBody.innerHTML = '<tr><td colspan="7">Carregando...</td></tr>';
    const qs = currentFilterParams();
    const response = await apiFetch(`/links${qs ? `?${qs}` : ''}`);
    const rows = response.data;

    if (!rows.length) {
      linksTableBody.innerHTML = '<tr><td colspan="7">Nenhum link encontrado.</td></tr>';
      return;
    }

    linksTableBody.innerHTML = rows.map((item) => `
      <tr>
        <td><code>${escapeHtml(item.code)}</code></td>
        <td><a href="${escapeHtml(item.short_url)}" target="_blank">${escapeHtml(item.short_url)}</a></td>
        <td><small>${escapeHtml(item.original_url)}</small></td>
        <td>${item.clicks}</td>
        <td><span class="badge ${item.active ? 'active' : 'inactive'}">${item.active ? 'Ativo' : 'Inativo'}</span></td>
        <td>${formatDate(item.created_at)}</td>
        <td>
          <div class="actions">
            <button class="secondary" onclick="viewClicks('${escapeHtml(item.code)}')">Cliques</button>
            <button onclick="toggleLink('${escapeHtml(item.code)}')">${item.active ? 'Desativar' : 'Ativar'}</button>
            <button class="danger" onclick="deleteLink('${escapeHtml(item.code)}')">Excluir</button>
          </div>
        </td>
      </tr>
    `).join('');
  } catch (error) {
    linksTableBody.innerHTML = `<tr><td colspan="7">Erro: ${escapeHtml(error.message)}</td></tr>`;
  }
}

async function viewClicks(code) {
  try {
    clicksTitleHint.textContent = `Histórico do link: ${code}`;
    clicksTableBody.innerHTML = '<tr><td colspan="4">Carregando...</td></tr>';
    const response = await apiFetch(`/links/${encodeURIComponent(code)}/clicks`);
    const rows = response.data.clicks;

    if (!rows.length) {
      clicksTableBody.innerHTML = '<tr><td colspan="4">Nenhum clique registrado.</td></tr>';
      return;
    }

    clicksTableBody.innerHTML = rows.map((item) => `
      <tr>
        <td>${formatDate(item.clicked_at)}</td>
        <td>${escapeHtml(item.ip_address || '-')}</td>
        <td><small>${escapeHtml(item.user_agent || '-')}</small></td>
        <td><small>${escapeHtml(item.referer || '-')}</small></td>
      </tr>
    `).join('');
  } catch (error) {
    clicksTableBody.innerHTML = `<tr><td colspan="4">Erro: ${escapeHtml(error.message)}</td></tr>`;
  }
}

async function toggleLink(code) {
  if (!confirm(`Deseja alterar o status do link ${code}?`)) return;
  try {
    await apiFetch(`/links/${encodeURIComponent(code)}/toggle`, { method: 'PATCH' });
    await loadSummary();
    await loadLinks();
  } catch (error) {
    alert(error.message);
  }
}

async function deleteLink(code) {
  if (!confirm(`Deseja excluir o link ${code}? Essa ação remove também o histórico de cliques.`)) return;
  try {
    await apiFetch(`/links/${encodeURIComponent(code)}`, { method: 'DELETE' });
    clicksTitleHint.textContent = 'Selecione um link para visualizar os cliques';
    clicksTableBody.innerHTML = '';
    await loadSummary();
    await loadLinks();
  } catch (error) {
    alert(error.message);
  }
}

window.viewClicks = viewClicks;
window.toggleLink = toggleLink;
window.deleteLink = deleteLink;

createLinkForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  createResult.textContent = 'Criando link...';

  const formData = new FormData(createLinkForm);
  const payload = {
    url: String(formData.get('url') || '').trim(),
    customCode: String(formData.get('customCode') || '').trim() || undefined,
  };

  try {
    const response = await apiFetch('/shorten', {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    createResult.textContent = JSON.stringify(response, null, 2);
    createLinkForm.reset();
    await loadSummary();
    await loadLinks();
  } catch (error) {
    createResult.textContent = `Erro: ${error.message}`;
  }
});

filtersForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  await loadLinks();
});

reloadLinksBtn.addEventListener('click', async () => {
  await loadSummary();
  await loadLinks();
});

loadSummary();
loadLinks();
