/**
 * 管理员登录页逻辑
 */
(function () {
  'use strict';

  const TOKEN_KEY = 'admin_token';

  var usernameInput = document.getElementById('usernameInput');
  var passwordInput = document.getElementById('passwordInput');
  var adminLoginForm = document.getElementById('adminLoginForm');
  var adminLoginBtn = document.getElementById('adminLoginBtn');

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

  // 如果已登录则跳转
  var token = localStorage.getItem(TOKEN_KEY);
  if (token) {
    window.location.href = '/admin/';
    return;
  }

  adminLoginForm.addEventListener('submit', async function (e) {
    e.preventDefault();

    var username = usernameInput.value.trim();
    var password = passwordInput.value;

    if (!username || !password) {
      showToast('请填写用户名和密码', 'error');
      return;
    }

    adminLoginBtn.disabled = true;
    adminLoginBtn.textContent = '登录中...';

    try {
      var resp = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username, password: password }),
      });
      var result = await resp.json();

      if (result.code === 0) {
        localStorage.setItem(TOKEN_KEY, result.data.token);
        // 保存管理员信息（含角色）
        if (result.data.admin) {
          localStorage.setItem('admin_info', JSON.stringify(result.data.admin));
        }
        showToast('登录成功', 'success');
        setTimeout(function () {
          window.location.href = '/admin/';
        }, 500);
      } else {
        showToast(result.message || '登录失败', 'error');
        adminLoginBtn.disabled = false;
        adminLoginBtn.textContent = '登录';
      }
    } catch (err) {
      showToast('网络错误', 'error');
      adminLoginBtn.disabled = false;
      adminLoginBtn.textContent = '登录';
    }
  });
})();
