This is a chinese chess game, developed for web platform.

## 对局预热与重开

进入大厅会创建一个 Worker，用初始局面静默搜索一次 d8。预热关闭开局库和跨搜索复用，不显示进度、不落子。预热结束后重置引擎。大厅会保留 Worker 和引擎内存，页面卸载时释放。

Restart 和返回大厅都会清除本局搜索状态，保留空闲 Worker、评估权重和导入的开局库。若此时预热或搜索尚未完成，或 Worker 已报错，则终止并重建。直接进入棋局时跳过补预热，避免首步排队。

在 Safari 验证实际对弈时，选择执黑让 AI 先走，对弈深度用默认的 12。等 AI 落子后连续重开 5 次，记录每次面板的 d12 累计秒数并取中位数。保持页面在前台，使用相同设置和初始局面，避免自定义开局库命中。

## 测速与测试

本地用以下命令分开检查速度、计数和详细计时。开启统计会增加耗时。构建产物不含统计代码，统计只能通过这些命令或开发服务器查看。

```sh
BENCH_WARMUP=1 BENCH_RUNS=5 BENCH_METRICS=0 node scripts/bench-search.mjs 12 play latest
node scripts/bench-search.mjs 12 play latest
node scripts/bench-search.mjs 12 play profile
node --test src/engine/js/*.test.mjs
node --test src/worker/*.test.mjs src/domain/*.test.mjs
```
