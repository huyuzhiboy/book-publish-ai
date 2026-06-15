/**
 * 管理后台主页逻辑
 */
(function () {
  'use strict';

  var TOKEN_KEY = 'admin_token';

  // 状态
  var currentPage = 1;
  var pageSize = 20;
  var totalCount = 0;
  var selectedUserId = null;

  // DOM
  var userTableBody = document.getElementById('userTableBody');
  var pageInfo = document.getElementById('pageInfo');
  var prevBtn = document.getElementById('prevBtn');
  var nextBtn = document.getElementById('nextBtn');
  var currentPageSpan = document.getElementById('currentPage');
  var searchInput = document.getElementById('searchInput');
  var statusFilter = document.getElementById('statusFilter');
  var searchBtn = document.getElementById('searchBtn');
  var logoutBtn = document.getElementById('logoutBtn');
  var adminName = document.getElementById('adminName');

  // 详情弹窗
  var detailOverlay = document.getElementById('detailOverlay');
  var detailBody = document.getElementById('detailBody');
  var closeDetailBtn = document.getElementById('closeDetailBtn');
  var toggleStatusBtn = document.getElementById('toggleStatusBtn');
  var viewLogsBtn = document.getElementById('viewLogsBtn');

  // 日志弹窗
  var logsOverlay = document.getElementById('logsOverlay');
  var logTableBody = document.getElementById('logTableBody');
  var closeLogsBtn = document.getElementById('closeLogsBtn');

  /**
   * 获取 Token
   */
  function getToken() {
    return localStorage.getItem(TOKEN_KEY);
  }

  /**
   * 检查登录状态
   */
  function checkAuth() {
    var token = getToken();
    if (!token) {
      window.location.href = '/admin/login.html';
      return false;
    }
    return true;
  }

  /**
   * API 请求
   */
  async function api(url, options) {
    options = options || {};
    var token = getToken();
    var headers = { 'Content-Type': 'application/json' };
    if (token) {
      headers['Authorization'] = 'Bearer ' + token;
    }
    var resp = await fetch(url, {
      method: options.method || 'GET',
      headers: headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    if (resp.status === 401) {
      localStorage.removeItem(TOKEN_KEY);
      window.location.href = '/admin/login.html';
      return null;
    }
    return await resp.json();
  }

  /**
   * 显示 Toast
   */
  function showToast(message, type) {
    type = type || 'info';
    var toast = document.createElement('div');
    toast.className = 'toast toast-' + type;
    toast.textContent = message;
    document.body.appendChild(toast);
    setTimeout(function () {
      toast.remove();
    }, 3000);
  }

  /**
   * 渲染用户列表
   */
  function renderUsers(data) {
    totalCount = data.total;
    currentPage = data.page;

    pageInfo.textContent = '共 ' + totalCount + ' 条';
    currentPageSpan.textContent = currentPage;
    prevBtn.disabled = currentPage <= 1;
    nextBtn.disabled = currentPage * pageSize >= totalCount;

    if (data.list.length === 0) {
      userTableBody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:#999;padding:40px;">暂无数据</td></tr>';
      return;
    }

    var html = '';
    data.list.forEach(function (user) {
      var statusHtml = user.status === 'active'
        ? '<span class="status-badge status-active">正常</span>'
        : '<span class="status-badge status-disabled">已禁用</span>';

      var quotaText = (user.generation_count || 0) + '/' + (window.__quotaLimit || '?');
      var quotaHtml = '<span style="font-size:12px;color:#666;">' + quotaText + '</span>';

      html += '<tr>' +
        '<td>' + user.id + '</td>' +
        '<td>' + (user.phone || '-') + '</td>' +
        '<td>' + (user.email || '-') + '</td>' +
        '<td>' + quotaHtml + ' <button class="btn btn-primary" style="padding:2px 8px;font-size:11px;" onclick="window.__resetQuota(' + user.id + ')">重置</button></td>' +
        '<td>' + statusHtml + '</td>' +
        '<td>' + user.created_at + '</td>' +
        '<td><button class="btn btn-primary" style="padding:4px 12px;font-size:12px;" onclick="window.__viewUser(' + user.id + ')">查看</button></td>' +
        '</tr>';
    });
    userTableBody.innerHTML = html;
  }

  /**
   * 加载用户列表
   */
  async function loadUsers() {
    var keyword = searchInput.value.trim();
    var status = statusFilter.value;
    var params = '?page=' + currentPage + '&pageSize=' + pageSize;
    if (keyword) params += '&keyword=' + encodeURIComponent(keyword);
    if (status) params += '&status=' + status;

    try {
      var result = await api('/api/admin/users' + params);
      if (result && result.code === 0) {
        renderUsers(result.data);
      } else {
        showToast(result ? result.message : '加载失败', 'error');
      }
    } catch (err) {
      showToast('网络错误', 'error');
    }
  }

  /**
   * 查看用户详情
   */
  async function viewUser(userId) {
    selectedUserId = userId;
    try {
      var result = await api('/api/admin/users/' + userId);
      if (result && result.code === 0) {
        var user = result.data;
        var statusHtml = user.status === 'active'
          ? '<span class="status-badge status-active">正常</span>'
          : '<span class="status-badge status-disabled">已禁用</span>';

        detailBody.innerHTML =
          '<div class="info-row"><span class="info-label">ID</span><span class="info-value">' + user.id + '</span></div>' +
          '<div class="info-row"><span class="info-label">手机号</span><span class="info-value">' + (user.phone || '-') + '</span></div>' +
          '<div class="info-row"><span class="info-label">邮箱</span><span class="info-value">' + (user.email || '-') + '</span></div>' +
          '<div class="info-row"><span class="info-label">已用/限额</span><span class="info-value">' + (user.generation_count || 0) + '/' + (window.__quotaLimit || '?') + '</span></div>' +
          '<div class="info-row"><span class="info-label">状态</span><span class="info-value">' + statusHtml + '</span></div>' +
          '<div class="info-row"><span class="info-label">注册时间</span><span class="info-value">' + user.created_at + '</span></div>' +
          '<div class="info-row"><span class="info-label">更新时间</span><span class="info-value">' + user.updated_at + '</span></div>';

        // 更新操作按钮
        if (user.status === 'active') {
          toggleStatusBtn.textContent = '禁用';
          toggleStatusBtn.className = 'btn btn-danger';
        } else {
          toggleStatusBtn.textContent = '启用';
          toggleStatusBtn.className = 'btn btn-success';
        }

        detailOverlay.style.display = 'flex';
      } else {
        showToast(result ? result.message : '加载失败', 'error');
      }
    } catch (err) {
      showToast('网络错误', 'error');
    }
  }

  // 暴露给 onclick
  window.__viewUser = viewUser;

  // 🔧 QUOTA 2026-06-13: 配额管理函数

  /**
   * 加载配额设置
   */
  async function loadQuotaSettings() {
    try {
      var result = await api('/api/admin/quota-settings');
      if (result && result.code === 0) {
        var enabled = result.data.enabled;
        var limit = result.data.limit;
        
        window.__quotaLimit = limit; // 保存到全局变量
        
        var quotaEnabled = document.getElementById('quotaEnabled');
        var quotaLimit = document.getElementById('quotaLimit');
        
        if (quotaEnabled) quotaEnabled.checked = enabled;
        if (quotaLimit) quotaLimit.value = limit;
      }
    } catch (err) {
      console.error('[Quota] 加载配额设置失败:', err);
    }
  }

  /**
   * 保存配额设置
   */
  async function saveQuotaSettings() {
    var quotaEnabled = document.getElementById('quotaEnabled');
    var quotaLimit = document.getElementById('quotaLimit');
    
    if (!quotaEnabled || !quotaLimit) {
      showToast('页面元素未找到', 'error');
      return;
    }
    
    var enabled = quotaEnabled.checked;
    var limit = parseInt(quotaLimit.value, 10);
    
    if (!limit || limit < 1 || limit > 100) {
      showToast('限额必须是 1-100 之间的整数', 'error');
      return;
    }
    
    try {
      var result = await api('/api/admin/quota-settings', {
        method: 'PUT',
        body: { enabled, limit }
      });
      
      if (result && result.code === 0) {
        window.__quotaLimit = limit;
        showToast('配额设置已更新', 'success');
        // 重新加载用户列表以更新显示的限额
        loadUsers();
      } else {
        showToast(result ? result.message : '保存失败', 'error');
      }
    } catch (err) {
      showToast('网络错误', 'error');
    }
  }

  /**
   * 重置用户配额
   */
  async function resetUserQuota(userId) {
    if (!confirm('确定要重置该用户的配额计数吗？')) {
      return;
    }
    
    try {
      var result = await api('/api/admin/users/' + userId + '/quota-reset', {
        method: 'PUT'
      });
      
      if (result && result.code === 0) {
        showToast('配额已重置', 'success');
        loadUsers();
        // 如果正在查看该用户详情，关闭详情弹窗
        if (selectedUserId === userId) {
          detailOverlay.style.display = 'none';
        }
      } else {
        showToast(result ? result.message : '操作失败', 'error');
      }
    } catch (err) {
      showToast('网络错误', 'error');
    }
  }

  // 暴露给 onclick
  window.__resetQuota = resetUserQuota;
  window.__saveQuotaSettings = saveQuotaSettings;

  /**
   * 变更用户状态
   */
  async function toggleUserStatus() {
    if (!selectedUserId) return;

    // 先获取用户当前状态
    var result = await api('/api/admin/users/' + selectedUserId);
    if (!result || result.code !== 0) {
      showToast('获取用户信息失败', 'error');
      return;
    }
    var newStatus = result.data.status === 'active' ? 'disabled' : 'active';

    try {
      var updateResult = await api('/api/admin/users/' + selectedUserId + '/status', {
        method: 'PUT',
        body: { status: newStatus },
      });

      if (updateResult && updateResult.code === 0) {
        showToast(newStatus === 'active' ? '已启用' : '已禁用', 'success');
        detailOverlay.style.display = 'none';
        loadUsers();
      } else {
        showToast(updateResult ? updateResult.message : '操作失败', 'error');
      }
    } catch (err) {
      showToast('网络错误', 'error');
    }
  }

  /**
   * 查看登录日志
   */
  async function viewLogs() {
    if (!selectedUserId) return;

    logTableBody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:#999;padding:20px;">加载中...</td></tr>';
    logsOverlay.style.display = 'flex';

    try {
      var result = await api('/api/admin/users/' + selectedUserId + '/logs');
      if (result && result.code === 0) {
        var logs = result.data.list;
        if (logs.length === 0) {
          logTableBody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:#999;padding:20px;">暂无记录</td></tr>';
          return;
        }
        var html = '';
        logs.forEach(function (log) {
          var loginType = log.login_type === 'phone' ? '手机号' : '邮箱';
          html += '<tr>' +
            '<td>' + loginType + '</td>' +
            '<td>' + log.login_value + '</td>' +
            '<td>' + (log.ip_address || '-') + '</td>' +
            '<td>' + log.created_at + '</td>' +
            '</tr>';
        });
        logTableBody.innerHTML = html;
      } else {
        logTableBody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:#ff4d4f;padding:20px;">加载失败</td></tr>';
      }
    } catch (err) {
      logTableBody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:#ff4d4f;padding:20px;">网络错误</td></tr>';
    }
  }

  // ===== 事件绑定 =====

  // 搜索
  searchBtn.addEventListener('click', function () {
    currentPage = 1;
    loadUsers();
  });

  searchInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      currentPage = 1;
      loadUsers();
    }
  });

  statusFilter.addEventListener('change', function () {
    currentPage = 1;
    loadUsers();
  });

  // 分页
  prevBtn.addEventListener('click', function () {
    if (currentPage > 1) {
      currentPage--;
      loadUsers();
    }
  });

  nextBtn.addEventListener('click', function () {
    if (currentPage * pageSize < totalCount) {
      currentPage++;
      loadUsers();
    }
  });

  // 🔧 QUOTA 2026-06-13: 配额管理 - 保存设置
  var saveQuotaBtn = document.getElementById('saveQuotaBtn');
  if (saveQuotaBtn) {
    saveQuotaBtn.addEventListener('click', function () {
      if (window.__saveQuotaSettings) {
        window.__saveQuotaSettings();
      }
    });
  }

  // 退出登录
  logoutBtn.addEventListener('click', function () {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem('admin_info');
    window.location.href = '/admin/login.html';
  });

  // 详情弹窗
  closeDetailBtn.addEventListener('click', function () {
    detailOverlay.style.display = 'none';
  });

  detailOverlay.addEventListener('click', function (e) {
    if (e.target === detailOverlay) {
      detailOverlay.style.display = 'none';
    }
  });

  toggleStatusBtn.addEventListener('click', toggleUserStatus);
  viewLogsBtn.addEventListener('click', viewLogs);

  // 日志弹窗
  closeLogsBtn.addEventListener('click', function () {
    logsOverlay.style.display = 'none';
  });

  logsOverlay.addEventListener('click', function (e) {
    if (e.target === logsOverlay) {
      logsOverlay.style.display = 'none';
    }
  });

  // ===== 初始化 =====
  if (checkAuth()) {
    var adminInfo = null;
    try {
      adminInfo = JSON.parse(localStorage.getItem('admin_info') || '{}');
    } catch (e) {}
    var nameText = adminInfo && adminInfo.username ? adminInfo.username : '管理员';
    var roleBadge = '';
    if (adminInfo && adminInfo.role === 'superadmin') {
      roleBadge = ' <span style="background:#ff4d4f;color:#fff;font-size:11px;padding:1px 6px;border-radius:4px;margin-left:6px;">超级管理员</span>';
    } else if (adminInfo && adminInfo.role) {
      roleBadge = ' <span style="background:#1890ff;color:#fff;font-size:11px;padding:1px 6px;border-radius:4px;margin-left:6px;">' + adminInfo.role + '</span>';
    }
    adminName.innerHTML = nameText + roleBadge;
    loadUsers();
    // 🔧 QUOTA 2026-06-13: 加载配额设置
    if (window.__loadQuotaSettings) {
      window.__loadQuotaSettings();
    } else if (typeof loadQuotaSettings === 'function') {
      loadQuotaSettings();
    }
  }
})();
