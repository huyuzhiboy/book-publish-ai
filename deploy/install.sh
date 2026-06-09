#!/bin/bash
# 微爪书 · 腾讯云一键部署脚本
# 使用方法：在服务器上执行
#   curl -fsSL https://你的域名/install.sh | bash
# 或手动下载后执行：bash install.sh

set -e  # 遇到错误立即退出

echo "=========================================="
echo "  微爪书 · 腾讯云部署脚本"
echo "=========================================="
echo ""

# 检查是否已安装 Node.js
if command -v node &> /dev/null; then
    NODE_VERSION=$(node -v)
    echo "[✓] Node.js 已安装: $NODE_VERSION"
else
    echo "[→] 正在安装 Node.js 22..."
    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
    sudo apt-get install -y nodejs
    echo "[✓] Node.js 安装完成: $(node -v)"
fi

# 检查是否已安装 PM2
if command -v pm2 &> /dev/null; then
    echo "[✓] PM2 已安装"
else
    echo "[→] 正在安装 PM2..."
    sudo npm install -g pm2
    echo "[✓] PM2 安装完成"
fi

# 创建应用目录
APP_DIR="/home/ubuntu/weizhuashu"
echo "[→] 创建应用目录: $APP_DIR"
mkdir -p $APP_DIR/server
cd $APP_DIR

echo ""
echo "[✓] 目录创建完成"
echo ""
echo "=========================================="
echo "  下一步：上传项目文件"
echo "=========================================="
echo ""
echo "请在【本地 Mac】终端执行以下命令："
echo ""
echo "  cd /Users/huanyang/WorkBuddy/2026-06-03-19-18-39/book-publish-ai"
echo "  tar -czf weizhuashu.tar.gz server/ index.html assets/"
echo "  scp weizhuashu.tar.gz ubuntu@你的公网IP:/home/ubuntu/"
echo ""
echo "上传完成后，在【服务器】执行："
echo ""
echo "  cd /home/ubuntu"
echo "  tar -xzf weizhuashu.tar.gz -C $APP_DIR"
echo "  cd $APP_DIR/server"
echo "  npm install --production"
echo "  pm2 start server.js --name weizhuashu"
echo "  pm2 save"
echo ""
echo "=========================================="
echo "  配置环境变量"
echo "=========================================="
echo ""
echo "执行以下命令创建 .env 文件："
echo ""
cat << 'ENVEOF'
cat > $APP_DIR/server/.env << 'EOF'
ANTHROPIC_API_KEY=sk-559d3d9ff02fcacc04114bae6655be52f2e454ad6c07142e89add26a02eb3035
ANTHROPIC_BASE_URL=https://unity2.ai
PORT=3001
CLAUDE_MODEL=claude-sonnet-4-5-20250929
CACHE_TTL_MINUTES=30
LOCAL_THRESHOLD_CHARS=30
USAGE_STATS_ENABLED=true
EOF
ENVEOF
echo ""
echo "=========================================="
echo "  部署完成！"
echo "=========================================="
echo ""
echo "访问测试：http://你的公网IP:3001/index.html"
echo ""
echo "常用命令："
echo "  pm2 status          # 查看状态"
echo "  pm2 logs weizhuashu # 查看日志"
echo "  pm2 restart weizhuashu  # 重启"
echo ""
