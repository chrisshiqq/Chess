This is a chinese chess game, developed for web platform.

## 测速与测试

本地用以下命令分开检查速度、计数和详细计时。开启统计会增加耗时。构建产物和开发服务器都不含统计代码，统计只能通过这些命令查看。

```sh
BENCH_WARMUP=1 BENCH_RUNS=5 BENCH_METRICS=0 node scripts/bench-search.mjs 12 play latest
node scripts/bench-search.mjs 12 play latest
node scripts/bench-search.mjs 12 play profile
node --test src/engine/js/*.test.mjs
node --test src/worker/*.test.mjs src/domain/*.test.mjs
```

`npm run dev` 会按构建参数打包引擎 Worker，思考速度与构建版一致。
