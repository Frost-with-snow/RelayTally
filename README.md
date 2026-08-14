# RelayTally

OpenCode Zen 免费模型本地中转 + token 用量统计

## 功能

- 本地中转，自动注入 OpenCode Zen 所需的请求头
- 记录每次请求的 token 消耗
- Web 监控界面，实时查看用量统计

## 快速开始

```bash
# 直接运行
node relay.cjs

# 或使用启动脚本（Windows，自动检测 node 环境）
start-relay.bat
```

## 调用方式

中转启动后，暴露标准的 OpenAI 兼容端点：

```
POST http://127.0.0.1:22122/zen/v1/chat/completions
```

示例（curl）：

```bash
curl http://127.0.0.1:22122/zen/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"deepseek-v4-flash-free","messages":[{"role":"user","content":"你好"}]}'
```

可用模型：`deepseek-v4-flash-free`、`mimo-v2.5-free`、`nemotron-3-ultra-free`

## 监控界面

访问 `http://127.0.0.1:22123/` 查看实时用量统计

## 注意事项

⚠️ 临时免费服务，随时可能失效  
⚠️ 请勿发送敏感数据
