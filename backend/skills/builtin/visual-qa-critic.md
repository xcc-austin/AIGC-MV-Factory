---
name: visual-qa-critic
version: 1.0.0
category: qa
badge: ""
description: 多模态关键帧审片红线判定与可执行 TSX 自愈修复指令规范
enabled: true
---

# Visual QA 多模态审片清单

1. **阻断红线**：黑屏/纯白空帧、歌词截断或越界、文字与背景融为一体不可读。
2. **可执行修复指令**：明确指出需修改的布局属性、字号、遮罩透明度或配色，便于 Coder Agent 一次修复通过。
