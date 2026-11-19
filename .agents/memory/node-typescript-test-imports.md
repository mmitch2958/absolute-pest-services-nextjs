---
name: Node TypeScript test imports
description: Keep native Node test imports and TypeScript checking compatible.
---

In this repository, test scripts using Node's native TypeScript support need explicit `.ts` import suffixes for ESM resolution. Keep those suffixes and enable `allowImportingTsExtensions` while `noEmit` is true; do not remove the suffix just to silence TS5097.

**Why:** Removing `.ts` may let TypeScript pass but causes Node's ESM test runner to fail resolving the extensionless TypeScript module.

**How to apply:** When fixing TS5097 on these tests, preserve runtime import paths, enable the no-emit compiler option, and rerun the exact package test script.
