# config/ — 宿主语义复现配置

约束类配置（「同一批用例在 CI/POSIX 宿主语义下是否成立」）归门禁仓所有，产品仓不再保留：

- `vitest.ci-linux.config.ts` — 叠 CI 装置（`tests/ci-linux.setup.ts`），对应门禁 `ci:linux`
- `vitest.posix-host.config.ts` — 只叠 POSIX 宿主轴（`tests/posix-host.setup.ts`），对应门禁 `posix-host`

两者都从产品仓 `vitest.config.ts` 派生（只追加 setup、剔除 coverage），避免复制测试作用域造成漂移。
被复用的装置本体仍在产品仓 `tests/`（供产品测试与两条 profile 共用）。
