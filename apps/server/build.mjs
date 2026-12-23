/**
 * 서버를 파일 하나(dist/index.mjs)로 미리 묶는다 (4.2.1).
 *
 * 무료 서버는 자고 있다가 접속이 오면 처음부터 켜진다. 켤 때마다 tsx 로 TypeScript 를 바꾸면 0.1 CPU 에서 몇 초가 걸린다: 그 일을 빌드 때 한 번만 한다.
 * dist 는 src 와 같은 깊이에 있어야 한다. 화면 파일(apps/client/dist)의 자리를 이 파일의 자리에서 찾는다 (index.ts CLIENT_DIST).
 */
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

await build({
  absWorkingDir: fileURLToPath(new URL('.', import.meta.url)),
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // 오류가 났을 때 원래 파일의 줄 번호가 나오게 (node --enable-source-maps)
  sourcemap: true,
  // pg 가 있으면 쓰는 네이티브 모듈: 깔지 않았다
  external: ['pg-native'],
  // ws · pg 는 CommonJS 라 묶은 뒤에도 require 로 node 의 모듈을 부른다
  banner: { js: "import { createRequire as __createRequire } from 'node:module';\nconst require = __createRequire(import.meta.url);" },
  logLevel: 'warning',
});
