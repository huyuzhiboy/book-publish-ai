# 微爪书 · 腾讯云部署指南

## 前置准备

1. 腾讯云账号（使用你的腾讯会员登录）
2. 已实名认证的账号（部署 Node.js 应用需要）
3. 本部署包（deploy 目录）

---

## 第一步：购买腾讯云服务器

1. 访问 https://cloud.tencent.com
2. 登录后进入 **云服务器 CVM** → **实例** → **新建实例**
3. 推荐配置（最便宜套餐）：
   - **地域**：选离你最近的（如广州/上海）
   - **机型**：**标准型 S5.SMALL1**（1核1G，约 ¥0.09/小时，约 ¥65/月）
   - 或选 **轻量应用服务器**（更便宜，约 ¥50/月，流量包足够）
   - **镜像**：选择 **Ubuntu Server 22.04 LTS**
   - **系统盘**：默认 20GB SSD 云硬盘（够用）
   - **公网 IP**：勾选"分配公网 IP 地址"
   - **带宽**：**按流量付费**，1Mbps（省成本）
   - **安全组**：勾选"开启安全组"，允许 TCP:3001 端口
   - **登录方式**：**密码**，设置一个好记的密码
4. 点击"立即购买"，完成支付

---

## 第二步：连接服务器

购买成功后，在 CVM 实例列表找到你的服务器公网 IP（如 `1.2.3.4`）。

### Mac/Linux 用户：
```bash
ssh ubuntu@你的公网IP
# 输入密码（输入时屏幕不显示，正常输入后回车）
```

### Windows 用户：
下载 PuTTY 或直接使用腾讯云控制台的"登录"按钮（WebShell）。

---

## 第三步：在服务器上部署

连接成功后，复制粘贴以下命令（每行复制一条，回车执行）：

### 3.1 安装 Node.js 22

```bash
# 更新系统
sudo apt update && sudo apt upgrade -y

# 安装 Node.js 22
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs

# 验证安装
node -v
npm -v
```

### 3.2 上传项目代码

**方法 A：使用 SCP（在你本地 Mac 终端执行）**

```bash
# 在你的 Mac 上执行（退出 SSH，回到本地终端）
cd /Users/huanyang/WorkBuddy/2026-06-03-19-18-39/book-publish-ai
tar -czf weizhuashu.tar.gz server/ index.html assets/

# 上传到服务器
scp weizhuashu.tar.gz ubuntu@你的公网IP:/home/ubuntu/

# 然后重新 SSH 连接服务器，继续下面的操作
ssh ubuntu@你的公网IP
```

**方法 B：使用 Git（如果你有 GitHub 仓库）**

```bash
# 在服务器上
git clone https://github.com/你的用户名/book-publish-ai.git
cd book-publish-ai
```

### 3.3 解压并安装依赖

```bash
# 解压
mkdir -p ~/weizhuashu
cd ~/weizhuashu
tar -xzf /home/ubuntu/weizhuashu.tar.gz

# 安装依赖
cd server
npm install --production

# 验证安装
ls node_modules/
```

### 3.4 配置环境变量

```bash
# 创建 .env 文件
cat > ~/weizhuashu/server/.env << 'EOF'
ANTHROPIC_API_KEY=sk-559d3d9ff02fcacc04114bae6655be52f2e454ad6c07142e89add26a02eb3035
ANTHROPIC_BASE_URL=https://unity2.ai
PORT=3001
CLAUDE_MODEL=claude-sonnet-4-5-20250929
CACHE_TTL_MINUTES=30
LOCAL_THRESHOLD_CHARS=30
USAGE_STATS_ENABLED=true
EOF

# 验证
cat ~/weizhuashu/server/.env
```

### 3.5 使用 PM2 守护进程（保证服务持续运行）

```bash
# 安装 PM2
sudo npm install -g pm2

# 启动服务
cd ~/weizhuashu/server
pm2 start server.js --name weizhuashu

# 设置开机自启
pm2 startup
sudo env PATH=$PATH:/usr/bin pm2 startup systemd -u ubuntu --hp /home/ubuntu
pm2 save

# 查看状态
pm2 status
pm2 logs weizhuashu
```

---

## 第四步：配置腾讯云安全组（开放端口）

1. 回到腾讯云控制台 → **云服务器 CVM** → **安全组**
2. 点击你的安全组 → **入站规则** → **添加规则**
3. 填写：
   - 类型：自定义
   - 来源：0.0.0.0/0
   - 协议端口：TCP:3001
   - 策略：允许
4. 点击"完成"

---

## 第五步：测试访问

在浏览器访问：`http://你的公网IP:3001/index.html`

如果看到微爪书页面，说明部署成功！

---

## 常见问题

### Q1：访问不了？
- 检查安全组是否开放了 3001 端口
- 检查服务器防火墙：`sudo ufw status`（如果是 inactive 就没问题）
- 检查 PM2 状态：`pm2 status`

### Q2：如何让端口变成 80（不用输端口号）？
配置 Nginx 反向代理（可选，进阶）：

```bash
sudo apt install -y nginx
sudo nano /etc/nginx/sites-available/weizhuashu
```

粘贴以下内容（替换 `你的公网IP`）：
```
server {
    listen 80;
    server_name 你的公网IP;

    location / {
        proxy_pass http://localhost:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }
}
```

然后：
```bash
sudo ln -s /etc/nginx/sites-available/weizhuashu /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl restart nginx
```

现在访问 `http://你的公网IP` 即可（不用加端口号）。

---

## 成本估算

| 项目 | 配置 | 月费用 |
|------|------|--------|
| 轻量应用服务器 | 1核1G，20GB SSD，1Mbps 带宽 | ~¥50 |
| 或云服务器 CVM | 1核1G，按量计费 | ~¥65 |
| Claude API 调用 | 按实际使用量 | 另计 |

**推荐：轻量应用服务器**（更便宜，适合个人测试）。

---

## 更新代码

当你本地修改了代码，需要更新服务器：

```bash
# 本地打包
cd /Users/huanyang/WorkBuddy/2026-06-03-19-18-39/book-publish-ai
tar -czf weizhuashu.tar.gz server/ index.html assets/
scp weizhuashu.tar.gz ubuntu@你的公网IP:/home/ubuntu/

# 服务器上解压并重启
ssh ubuntu@你的公网IP
cd ~/weizhuashu
tar -xzf /home/ubuntu/weizhuashu.tar.gz
pm2 restart weizhuashu
```

---

## 备用：使用腾讯云轻量应用服务器（更简单）

如果不想手动配置，可以选择 **轻量应用服务器**：

1. 购买时选择 **应用镜像** → **Node.js**（已预装 Node.js 环境）
2. 登录后直接上传代码，运行 `npm install && pm2 start server.js`
3. 在轻量服务器控制台 → **防火墙** → 添加规则：TCP:3001

步骤更少，适合快速部署。
