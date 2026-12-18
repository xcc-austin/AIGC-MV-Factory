---
name: audio-reactive-remotion
version: 1.0.0
category: coding
badge: New
description: Remotion 确定性三频段音画踩点与零报错 TSX 代码编写规范
enabled: true
---

# Audio-Reactive Remotion 代码规范

1. **100% 确定性渲染**：禁止 `Math.random()` / `Date.now()`，全部动效由 `frame`、`fps`、三角函数或 `remotion` 的 `random(seed)` 派生。
2. **三频段映射**：`bass` 驱动镜头冲击缩放与光晕，`energy` 驱动主体排版呼吸，`high` 驱动粒子闪烁与网格辉光。
3. **编译零报错**：仅导入 `react`、`remotion`、`../../primitives`、`../../types/mv`，严格实现 `SceneComponentProps`。
