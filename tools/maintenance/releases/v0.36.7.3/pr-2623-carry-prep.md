# PR #2623 carry preparation for the next maintained release

Prepared 2026-11-29. This record is input for the formal v0.36.7.3 audit. It is
not a complete release record: the formal release still re-audits every open PR,
writes `audit.md`, `manifest.tsv` and `pr-audit.tsv`, and runs the full gates.

## Source

- Upstream PR: https://github.com/tiann/hapi/pull/2623 (OPEN, MERGEABLE, merge state UNSTABLE)
- Audited head: `4957d2768e80d4260b4d1f969853487fb05f8e68` (merge base `88c2c1372274600b5614dfcd2e79aeb1ead7ddc1`)
- HAPI Bot at that exact head: All stages passed, 2 Minor findings (see risks).
- Functional CI at that head: everything succeeded except iOS. The 5 iOS failures
  (`TranscriptRefreshTests` x2, `TranscriptTypographyTests` x3) match the upstream
  baseline at `7c5ebbc7`. The iPad stage was cancelled at the job time limit.
- Previous decision (v0.36.7.2): defer at `1ef7f1e01`.

## Proposed pr-audit row

```text
pr-2623	swear01	4957d2768e80d4260b4d1f969853487fb05f8e68	carry	merge-unstable	clear	clean	4957d2768e80d4260b4d1f969853487fb05f8e68	exception	accepted-change	PERSONAL_PR_POLICY_EXCEPTION. 138 files, ~4.4k additions exceeds the manual-scope threshold; mapped below. Bot passed at the exact head with 2 Minor findings, so it is not a no-findings review. Upstream iOS checks fail on the known Transcript baseline. Behavior change: Follow-up default is Steer for ordinary sends, with a Hub settings.json followUpDefault.
```

## Base and replay

- Base: `origin/main` = tag `v0.36.7.2` = `31e2305ba3868f8942cb301c9d3a830f2e46c8b8` (upstream `6f7420aa` + carries).
- Method: squash the PR tree onto its merge base, then `git cherry-pick` (3-way) onto the base.
- Patch: `patches/0001-carry-upstream-pr-2623.patch`, which excludes `tools/maintenance/releases`.
  `git am -3` onto the base reproduces tree `eb80b17b00ecbea87c96aeb09724eeb34d10c4e8`.
- Conflicts: 10 content files (18 hunks) and 1 modify/delete. Resolutions are recorded in rerere.
  - Cursor launcher, queue, runCursor and tests: keep the fork's advertised slash-command
    catalog parameter and `sessionConfigLock`. Add the PR's `hubMessageId`, follow-up
    token and guarded claim. Commands still do not bind a Hub row.
  - Antigravity: the fork lacks the async image prompt build from upstream #2562. The PR's
    post-build recheck and its image-steer test do not apply; the existing pre-dispatch
    turn/permission recheck covers the text-only path.
  - Web composer: drop `clearCursorDrillDown` (not in the fork). Update the fork-only
    `HappyComposer.expandEnter.test.tsx` to the `ComposerSendSelection` ref.
  - `SessionChat.config-visibility.test.tsx` comes from upstream #2588 (not in the fork).
    The PR's follow-up case moves to `SessionChat.followUpDefault.test.tsx`, and the
    #2588 flavor tables are not carried.
  - iOS `Localizable.xcstrings`: apply the PR's 3 added and 2 removed keys as a
    block-level splice.
- When the next release rebases onto an upstream that contains #2562/#2588, regenerate
  this carry from the live PR head instead of replaying this patch.

## Verification on the carried tree (swever, niced)

- `bun typecheck` (cli, web, hub, relay): pass.
- CLI vitest on claude, cursor, agy, opencode, codex/shared, pi, modules/common/remote,
  modules/pingPeer, MessageQueue2, api, parity: 169 files, 3616 passed, 22 skipped.
- Hub `bun test` on sync, web/routes, config, socket, store: 1994 passed, 2 failed.
  The 2 failures are the passkey dynamic Bun bundle/executable tests, which fail the
  same way on the untouched `31e2305`.
- Web vitest on AssistantChat, SessionChat, messageDelivery, useSendMessage, api client,
  settings, assistant-runtime: all passed once the #2588 tables were removed.
- `bun run gen:fixtures`: no drift. `git diff --check`: clean.
- Not run here: full `bun run test`, e2e, CLI integration, Android/iOS native. They run in CI.

## Residual risks (bot Minor findings at 4957d276, not fixed)

- Cursor/Antigravity: if ACP rejects a follow-up after stdin dispatch, the detached
  restore can let a later Queue send start the next turn first.
- iOS/Android Pi legacy steer: a guarded turn token that appears during attachment
  staging is not rechecked before the legacy `deliveryMode: steer` send.
