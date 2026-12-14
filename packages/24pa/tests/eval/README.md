# 原话评测

这里保留 #451 和 #454 的中英文原话、否定、改投、资料排除和多报告样本，包含第 68 轮复现。评测对象是指定版本模型的真实输出和随后的业务投影。默认单测与隔离宿主使用受控模型，单独验证结构校验、授权、确认及落库。

取得模型调用授权后，在隔离环境按 `lib/requirement.js` 的 `requirementPrompt` 和 `understandWith` 输入约定采集，勿挂载工具。每个入口和原话组合保存一次原始结果。文件为 UTF-8 JSON Lines，每行包含 `entry`（desktop 或 application）、`text`（原话）和 `output`（未解析的原始回答字符串）。不要存入账号或密钥。多组模型或多轮实测分别留档，记录模型、日期和所测提交。

在包目录构建后运行以下命令。可以用 Vitest 的 `-t` 只选取已采集的样本。缺少输出、重复或结构不合格都不会被当成正确答案。

```sh
npm run build
PA24_REQUIREMENT_RESPONSES=/path/to/responses.jsonl node_modules/.bin/vitest run --config vitest.eval.config.mjs
```
