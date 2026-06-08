#!/bin/bash
# 图书出版AI系统 - 启动脚本

cd "$(dirname "$0")"

# 优先使用本地 node_modules，回退到全局 workspace
if [ -d "./node_modules" ]; then
  NODE_PATH="$(pwd)/node_modules"
else
  NODE_PATH="/Users/huanyang/.workbuddy/binaries/node/workspace/node_modules"
fi

NODE_PATH="$NODE_PATH" \
  /Users/huanyang/.workbuddy/binaries/node/versions/22.22.2/bin/node \
  server.js
