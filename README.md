This is a chinese chess game, developed for web platform.

## d12 首步测速

运行 `npm run build` 后，使用与游戏同一站点的 `bench.html`。在 iPhone 上等设备降温，用 Safari 打开该页，点击「开始测速」并保持在前台。页面会在同一个生产 Worker 中预热一次，再连续测五次。每次都从初始局面红方先走，关闭开局库、跨搜索置换表复用和性能统计。只用引擎返回的 `thinkingTime` 计算中位数。

每次结果须达到深度 12、着法编码 2454、分数 7。切到后台、手动停止、单次超时或结果异常都会中止整组测速。

本地用以下命令分开检查速度、计数和详细计时。开启统计会增加耗时。

```sh
BENCH_WARMUP=1 BENCH_RUNS=5 BENCH_METRICS=0 node scripts/bench-search.mjs 12 play latest
node scripts/bench-search.mjs 12 play latest
node scripts/bench-search.mjs 12 play profile
node --test src/engine/js/*.test.mjs
```
