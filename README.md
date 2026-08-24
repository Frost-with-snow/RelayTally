# RelayTally

OpenCode Zen 免费模型本地中转 + token 用量统计

## 功能

- 本地中转，自动注入 Zen 所需的请求头
- 双通道：直连（22122）+ Clash 代理（22124）
- Web 界面：用量统计、实时日志、finish-fix 配置
- 记录每次请求的 token 消耗，支持自动刷新

## 快速开始

```bash
# 直接运行
node relay.cjs

# 或使用启动脚本（Windows，自动检测 node 环境）
start-relay.bat          # 普通启动
start-relay-clean.bat    # 强制重启（清理旧进程）
```

## 调用方式

中转启动后，暴露标准的 OpenAI 兼容端点：

```
POST http://127.0.0.1:22122/zen/v1/chat/completions
```

**配置到 OpenAI 兼容客户端（DSH、openai SDK 等）时，填 base_url**：

```
http://127.0.0.1:22122/zen/v1
```

示例（curl）：

```bash
curl http://127.0.0.1:22122/zen/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"deepseek-v4-flash-free","messages":[{"role":"user","content":"你好"}]}'
```

## Web 界面

`http://127.0.0.1:22123/` — 集成界面，包含三个标签页：

- **使用统计** — token 消耗趋势图、分页日志、模型汇总，支持自动刷新
- **实时日志** — 需启动时带 `--log`，支持按请求/响应/错误/finish-fix 过滤
- **finish-fix 配置** — 在界面上直接勾选启用/禁用

其他端点：

- `GET /free-models` — 查询当前可用的免费模型列表
- `GET /api/usage` — 使用统计数据（JSON）

## 注意事项

⚠️ 免费模型请勿发送敏感数据
