# 贡献指南

感谢你帮助改进 Video Download Manager。提交代码前请先阅读 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) 和 [SECURITY.md](SECURITY.md)。安全问题必须通过私密渠道报告。

## 开发环境

需要 Node.js 22.13 或更高的 22.x 版本，或 Node.js 24.x。仓库通过 `packageManager` 字段固定 pnpm 版本，因此请使用 Corepack，不要提交其他包管理器的锁文件。

```powershell
corepack install
corepack pnpm install --frozen-lockfile
Copy-Item .env.example .env
corepack pnpm dev
```

Linux 和 macOS 可将最后两条配置命令替换为：

```bash
cp .env.example .env
corepack pnpm dev
```

真实解析和下载还需要 yt-dlp 与 FFmpeg。浏览器登录及端到端浏览器测试需要兼容的 Chrome、Edge 或 Chromium。测试不会使用真实账号，且会在隔离的临时目录和模拟下载模式中运行。

## 开发流程

1. 从目标分支创建范围明确的功能分支。
2. 保持改动聚焦；不要顺带格式化或重构无关文件。
3. 为行为变化补充自动化测试，并同步更新面向用户的文档。
4. 提交前运行与改动风险相匹配的检查。

基础检查：

```bash
corepack pnpm typecheck
corepack pnpm build
corepack pnpm test
```

修改页面交互、认证流程或浏览器集成时，还应运行：

```bash
corepack pnpm test:browser
```

修改容器相关文件时，请额外执行 `docker build .` 并确认 `/api/health` 健康检查通过。

## Pull Request

Pull Request 应说明问题、实现方式、用户可见变化、验证结果和剩余风险。界面改动请附桌面与移动端截图；接口或配置变化请提供兼容性说明。

提交前确认：

- 没有提交 `.env`、Cookie、数据库、下载文件、浏览器资料、令牌或代理凭据；
- 新依赖确有必要，许可证与维护状态适合公开项目；
- 不依赖本机绝对路径、个人浏览器配置或未记录的外部服务；
- 测试不访问真实账号，不会产生不可逆的外部操作；
- 代码、文档和变更日志保持一致。

维护者可能要求拆分过大的 Pull Request，或拒绝无法安全验证、违反平台条款或规避访问控制的功能。
