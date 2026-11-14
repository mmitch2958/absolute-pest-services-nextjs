---
name: Npm override compatibility
description: Constraints for applying security overrides to transitive npm dependencies.
---

Avoid broad overrides unless the upstream dependency tree has been verified against them.

**Why:** npm rejects a package that is both a direct dependency and a literal override, and forcing a newer transitive package can change its export shape or violate another consumer's expected API. Security audit output can list a fix for one transitive package even when the parent dependency does not safely support that resolution.

**How to apply:** Keep direct dependency security pins in `dependencies`, not duplicated in `overrides`. For a transitive advisory, update the parent package first. If an override is considered, install it in isolation, run the affected toolchain and `npm audit`, and revert it if the tree gains findings or consumers fail.