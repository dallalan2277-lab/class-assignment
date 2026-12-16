// Vite 설정 — 설치 없이 브라우저에서 바로 실행되는 정적 SPA (GitHub Pages 등 하위 경로 배포 호환)
// - base: './'  → 모든 애셋을 상대 경로로 (하위 폴더에 올려도 동작)
// - worker.format: 'es' → 엔진 Worker 를 ES module 로 빌드(HiGHS 동적 import 를 코드 분할하려면 필요)
// - highs.wasm 은 Worker 안에서 `import('highs/runtime?url')` 로 정적 애셋(dist/assets/highs-*.wasm)이 되고,
//   그 URL 을 HiGHS locateFile 로 넘긴다 → 외부 CDN 요청 0건.
// - 학생 자료는 빌드 결과물에 들어가지 않는다(합성 픽스처는 test/ 아래에만 있음).
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

export default defineConfig({
  base: './',
  plugins: [preact()],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
    assetsInlineLimit: 0, // wasm 등을 data: URL 로 넣지 않고 파일로 둔다
  },
  optimizeDeps: { exclude: ['highs'] },
  assetsInclude: ['**/*.wasm'],
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
});
