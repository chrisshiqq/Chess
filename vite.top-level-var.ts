import type { Plugin } from 'vite';

// Worker 打包后，所有模块变量都成了同一个函数里的 const/let。JSC 在内层函数里读取它们时，
// 凡不能确定已初始化的都要插入检查，热函数的字节码因此多出 4%～10%，d12 慢约 1%。
// 模块求值顺序由 Rollup 保证，这里把最外层的声明改成 var，省去这些检查。
export const topLevelVar = (): Plugin => ({
  name: 'top-level-var',
  apply: 'build',
  renderChunk(code) {
    const starts: [number, number][] = [];
    const collect = (body: any[]) => {
      for (const node of body) {
        if (node.type === 'VariableDeclaration' && node.kind !== 'var') starts.push([node.start, node.kind.length]);
        const calls = node.type === 'ExpressionStatement'
          ? [node.expression]
          : node.type === 'VariableDeclaration' ? node.declarations.map((item: any) => item.init) : [];
        for (const call of calls) {
          // iife 产物的模块代码在立即执行的函数体内。
          if (call?.type === 'CallExpression' && /Function/.test(call.callee.type) &&
              call.callee.body.type === 'BlockStatement' && body.length <= 3) collect(call.callee.body.body);
        }
      }
    };
    collect((this.parse(code) as any).body);
    let result = code;
    for (const [start, length] of starts.sort((a, b) => b[0] - a[0])) {
      result = `${result.slice(0, start)}var${result.slice(start + length)}`;
    }
    return { code: result, map: null };
  }
});
