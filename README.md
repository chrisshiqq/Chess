This is a chinese chess game, developed for web platform.

## 测速与测试

本地用以下命令分开检查速度、计数和详细计时。开启统计会增加耗时。构建产物不含统计代码，统计只能通过这些命令或开发服务器查看。

```sh
BENCH_WARMUP=1 BENCH_RUNS=5 BENCH_METRICS=0 node scripts/bench-search.mjs 12 play latest
node scripts/bench-search.mjs 12 play latest
node scripts/bench-search.mjs 12 play profile
node --test src/engine/js/*.test.mjs
node --test src/worker/*.test.mjs src/domain/*.test.mjs
```
