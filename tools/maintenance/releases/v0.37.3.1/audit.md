# HAPI maintained release audit

Previous maintained release: v0.37.2.1

Official release: v0.37.3

Personal PR owner: swear01

Origin main: 5c0b951aa80bd0aae20642b3981e8ed63af97188
Upstream main: 12f090e00f937ff0e7860ad85b97273e20645bae

## Fork-only commits

- 5c0b951aa80bd0aae20642b3981e8ed63af97188 Merge pull request #78 from swear01/fix/directory-new-session-visible
- 1e78a82dbb193768aa4ff27292fc607f72eedccd fix(web): keep the per-directory new-session button visible
- 4cc561f213a1cf2b87518fed9b2912a0badd4fde Record the diff review in-flight edit fix in the v0.37.2.1 audit
- 8abdbb311c703f571dc7697d98e6ad15a1d59407 fix(ios): keep diff review drafts edited while their send is in flight
- ca0bb7c556f67a85f94f0aa3f22aa8a80cb097ab Record fork-only fixes in the v0.37.2.1 maintenance audit
- 0262d540fa6205191f62f1553b29064dd6e4cab2 docs: disclose fork-only fixes in the 0.37.2.1 release notes
- fab48af0d2cf5add87601e4540d6019776af4295 Update the v0.37.2.1 maintained release records
- 633db2142120fef2882c3a3401e34fa553410959 fix(ios): resize retained shell when switching back from agent mode
- 7e9459589875d2522cac709f6d22163af6ca2ba1 fix(ios): serialize message window snapshot persistence across actor reentrancy
- 8e8c6a33e22c7d865cdd6359462437f815b03b4c Update the v0.37.2.1 maintained release records
- 1268a7d84b8668e1aa5205783a6795de1c7ed212 fix(ios): keep diff review drafts until delivery succeeds
- 64c50abcd0c81f6f6168b854409646626002e0d8 fix(android): keep non-BMP surrogate pairs intact when percent-decoding markdown targets
- acd1c5c9539031ad1141abc974baa4be5b48d3db fix(ios): reset shell terminal emulator before reconnect replay
- 15ae3dfddb27c77ab496b8d87a7cc93f7e084982 Record the v0.37.2.1 maintained release
- 81afe48d4463b381f8b5fb5eaabf7f4d1e3351d0 Retain the pinned previous release records
- 1f66257b12619d3471def4c8b8a6599a951ae6cf docs: describe changes in the 0.37.2.1 maintenance release
- 244d86250b989157e6203e6db546e24bda2fb5be Set maintenance version to 0.37.2.1
- 158cfacb3ffe2145a9aa96f0e37ab71cb9d6e97a chore: retain maintained release tooling and audit history
- 755b7b95308ae8edb64bc39b6aed8eaba39a4489 fix(hub): reconcile maintained v38 databases with fcm_devices.preferences_json and run_id backfill
- 8e8818496ee8ef3005aa98d38973ae9ee327a7b3 fix(hub): admit follow-up sends in order while resolving the default
- c43a4e6bff9edda69f3e81b60e1a59a7b4f1570c Preserve rejected permission response details through Cloudflare
- bc9c7042525ed6e5680c491072f02dca77705c1c Fix Codex patch preview interactions and summaries
- d399ff469aba4fc5cdd148e5a7da2fd36fb7f7ff test(cli): wait for the Agy cancellation backoff to begin
- c9ab236a377e9417d87a4f4279fb6255729477c3 test(cli): preserve macOS path and Linux parser fixture isolation
- 57f3e47efd40c78a50b18e1b3e557a0d3b8b0bb6 fix(android): keep grapheme Matcher state valid
- 805a5c8d2a7531427097a88aae707eb8aaa5948b fix(android): retain Codex plan spinner and retry CAS
- dc05fde59be7d609adffa7966c5cde1293bb6859 chore(release): keep maintained release workflows and Bun 1.4.4
- 869bad1bc48fd9d2b6fb214d99e5bcf8a436282a Keep skill discovery roots and test HOME isolation
- 59b83616b3f00de50d65ac6ae3e8daf6384bac0d test: align cross-PR test mocks and labels
- f3bd67229256894680065b34462ca1a3dd57dbb4 Carry upstream PR #2630: fix(cursor): render plan, question and task events across clients
- 78752f1b7a552984c7de00add27acbb49bf5319f Carry upstream PR #2631: feat(cursor): display reported Cursor account quotas and billing-cycle reset
- 43119e11a1be56454fd9b537796d55eb56d2e45c Carry upstream PR #2649: feat(cursor): fork and rewind Cursor ACP chats from native store copies
- 2d7afaa7b62630bf0cf07717a59369173c15caa0 Carry upstream PR #2647: iOS: pick Cursor model variants from a submenu in live sessions
- 8f323c2d406276a1a273ba0731ba4f92b1e2efc8 Carry upstream PR #2342: perf(hub): index uninvoked local message lookup
- 71a1bca988d89d9b1862353397621cb09faf88cf Carry upstream PR #2737: feat(shared): optional peer-tool fields on citation steer helper
- 2500dd454bf046f96ba6fe2bef8930c91a7460fc Carry upstream PR #2735: feat(hub): work-graph open-loops query over work_ad status
- fc98a4f857455d6a78d23a173e820eba12a63ff6 Carry upstream PR #2459: fix(cli): send ready only when no input is pending
- 1c618fe89ba42359d001abb6f68e29a545fbe033 Carry upstream PR #2444: fix: unwrap local file:/// links in markdown and add bounded disk snapshot cache for generated media
- 259cda46f15fe79d8c6eda9262256d8c98a62548 Carry upstream PR #1729: fix(web): Enter inserts newline when composer is expanded
- 0f6cbc5d22bdb4ee07a0e4efa073911d0ac33305 Carry upstream PR #1711: feat(web): make detail headers horizontally scrollable
- e164e00a5f10ee8a123c936ec33e7f9be6e3b9a2 Carry upstream PR #1702: fix(web): debounce and cancel stale file searches
- 05b60d29c7237e853feecaa8763084bb6f677fea Carry upstream PR #1695: feat(web): add fullscreen preview for shared turns
- a8153639ad3a1c705221b934fc6a8a17a64bdf59 Carry upstream PR #1158: fix(web): unify session header display labels

## Open upstream pull requests

- #2828 [CLEAN] fix(cli): tolerate filler fields on session_job list @ c660aa8bf312ca1757d589d4b501a8c97481c7c7 (https://github.com/tiann/hapi/pull/2828)
- #2827 [CLEAN] fix(cli): give Antigravity quota commands 10s instead of 5s @ 411cb59f862aebe609bd6db3f5c1bb98c98f4def (https://github.com/tiann/hapi/pull/2827)
- #2825 [CLEAN] fix(android): draw the image viewer behind system bars @ 9f11c9c1bf1b673467ccef9b5e642f40139e1bbb (https://github.com/tiann/hapi/pull/2825)
- #2823 [CLEAN] refactor(android): share one percent-decoder between href policy and image routing @ 6662805fd22eba10a26ae5313417821732d8cead (https://github.com/tiann/hapi/pull/2823)
- #2821 [CLEAN] fix(cursor): retry "Stream ended without turnEnded" stream drops @ bb04554bd7f5bfe39ea73c20e86dedda71e39f6d (https://github.com/tiann/hapi/pull/2821)
- #2819 [CLEAN] fix(web): show the per-directory new-session button on touch devices @ a031c75b02a9bdf75497ae60aba64a46bfafb0c0 (https://github.com/tiann/hapi/pull/2819)
- #2817 [UNSTABLE] feat(hermes): integrate Hermes Agent through ACP @ 7c1613360ff00c53b41e6ef45653e603030cbe03 (https://github.com/tiann/hapi/pull/2817)
- #2816 [CLEAN] fix(ios): resize retained shell when switching back from agent mode @ 2a4c65f4fa780560c8e8d07effc0b361ef57cd98 (https://github.com/tiann/hapi/pull/2816)
- #2815 [UNSTABLE] fix(ios): keep diff review drafts until delivery succeeds @ e01dea67cce37cd21ce4a357f67432b82e1de4c5 (https://github.com/tiann/hapi/pull/2815)
- #2813 [CLEAN] fix(ios): reset shell terminal emulator before reconnect replay @ 62aa2321e938ecd7fed098d58f646b2b5dcedfdb (https://github.com/tiann/hapi/pull/2813)
- #2812 [CLEAN] fix(web): keep proxy HTML error pages out of error messages @ a2f1599286ce2f84f0be2ed47e86590b8e41762a (https://github.com/tiann/hapi/pull/2812)
- #2810 [CLEAN] perf(web): optimize streaming markdown rendering, file viewer, and realtime voice resilience @ 2cd8778415f5b2c6945cfc6af197874f76348b11 (https://github.com/tiann/hapi/pull/2810)
- #2809 [CLEAN] fix(cli): harden logger rotation, Claude SDK stderr/control/backpressure, and ACP tool-call tracking @ 674bc286739f2caa88c4348497bfad2624e0c1f5 (https://github.com/tiann/hapi/pull/2809)
- #2808 [draft] fix(cli): let DSH wait for a human answer without a timeout @ 8e242d553d5d9025555a0e146f079163a8ceecde (https://github.com/tiann/hapi/pull/2808)
- #2806 [CLEAN] perf(hub): stop resending answered requests' tool inputs on every state update @ 93bb9480cf6c6ece95f0305c5c6d394593b8f769 (https://github.com/tiann/hapi/pull/2806)
- #2805 [UNSTABLE] feat(web): optimize PWA, SSE, GET timeouts, media loading, uploads, and terminals for weak and slow networks @ e1489cd4ca2d9178c00efa6408b4a57b8a0f3c09 (https://github.com/tiann/hapi/pull/2805)
- #2804 [UNSTABLE] fix(cli,hub): unify multi-entry failover, harden RPC watchdog, control plane, and terminal reconnects @ 60c354da21156d807d023d0bfd60b9380e911b07 (https://github.com/tiann/hapi/pull/2804)
- #2803 [draft] feat(cli): dsh — keep the session live across dsh runtime and plugin updates @ b25eca24afb0a888ec52f7ace0475771adff5d90 (https://github.com/tiann/hapi/pull/2803)
- #2801 [CLEAN] perf(hub): improve HTTP, SSE, static asset, and SQLite efficiency on weak and slow networks @ 4bbbb225fda1d8464d73b9cb129c5a43f81d6dc1 (https://github.com/tiann/hapi/pull/2801)
- #2798 [CLEAN] feat(hub): add an agent-quota auto-refresh switch @ ca56ca02f79a176f9fc115feaa44d19b767401e3 (https://github.com/tiann/hapi/pull/2798)
- #2797 [CLEAN] feat(cli): dsh — send a turn again when it fails before any tool call on a transient error @ aead98ae9232d89cd154498c1ec7d2eb70646dd1 (https://github.com/tiann/hapi/pull/2797)
- #2796 [CLEAN] fix(cli): acp — keep framework log lines and a bare "Error:" off the transcript @ ca1a5fa1c489dc75bddb72e6f1c295453f880d6a (https://github.com/tiann/hapi/pull/2796)
- #2795 [CLEAN] refactor: declare native session id facts per flavor and read them through queries @ c5a194dcc954b80970bf0f13cb8c7e7b32aca25b (https://github.com/tiann/hapi/pull/2795)
- #2794 [CLEAN] feat(hub): support ServerChan Max and ServerChan 3 SendKey routing @ 3aa6340261c0c9ce517a9409dcff894c94611b5b (https://github.com/tiann/hapi/pull/2794)
- #2793 [CLEAN] fix(cli): dsh — replace the agent before the next message when its profile changed @ 1ee40eebe4853eb3f12c124805027bc1ba0d63f0 (https://github.com/tiann/hapi/pull/2793)
- #2791 [CLEAN] test(hub): advance the expiry clock from the cached session in steerDeliveryLifecycle @ 4f3ee5716ecf8acfe0a58fb7227bce314d7f2664 (https://github.com/tiann/hapi/pull/2791)
- #2790 [CLEAN] fix(web): size the Mark as read icon like the other session menu icons @ a3586a14ca60a9be2c8942e2c7d7418e30db80d1 (https://github.com/tiann/hapi/pull/2790)
- #2789 [CLEAN] hapi-group-leader: say what a leader that stays keeps outside its context @ b5001b41741da61e484206da4a2a12e20e898545 (https://github.com/tiann/hapi/pull/2789)
- #2788 [CLEAN] feat(hub): notify a group leader when a member stays blocked on a request @ 5c514a722ba21811f888b44c1a9e0518edfd8368 (https://github.com/tiann/hapi/pull/2788)
- #2787 [CLEAN] feat(web): add a cross-project Needs you filter to the session list @ c7c862f2224dde3ee86579b323f99fd602292e83 (https://github.com/tiann/hapi/pull/2787)
- #2786 [CLEAN] feat(hub,cli): mark a leader's own group members in list_peers and add --group @ ad241807eae42ce5feb7aaa605096514f1c3814e (https://github.com/tiann/hapi/pull/2786)
- #2784 [CLEAN] fix(cli): never send session-alive after session-end @ 5426c6903ef94053dba85b0d8402c12489a522ee (https://github.com/tiann/hapi/pull/2784)
- #2782 [CLEAN] perf(web): stop re-rendering every transcript row on each live message update @ b7e85c04a0b80b2008075ba29624d77eb23a9b94 (https://github.com/tiann/hapi/pull/2782)
- #2781 [CLEAN] fix(cli): forward the runner's childStarted:false on spawn errors @ 6c8101df5e04aae6e770d9e9909a9f324a0a3fe4 (https://github.com/tiann/hapi/pull/2781)
- #2780 [CLEAN] perf(web): subscribe to session quick-action mutations once per list @ 50723c96287c8708caa7a1158d2527e3b20f3167 (https://github.com/tiann/hapi/pull/2780)
- #2779 [CLEAN] feat(build): pin the tunwg download and verify its sha256 @ 8af5653b3e75881de925ce2123d07c9dd0ded440 (https://github.com/tiann/hapi/pull/2779)
- #2778 [CLEAN] fix(grok): keep tool_error stderr diagnostics out of the chat @ 7aa2caf629dc80349e08d306500a98898d0b69ca (https://github.com/tiann/hapi/pull/2778)
- #2773 [CLEAN] hapi-group-leader: let the hub wait for members' replies @ 1a362cc618b81495a97100d07982af8e309d873f (https://github.com/tiann/hapi/pull/2773)
- #2771 [CLEAN] fix(grok): prefer unified Grok Build for new HAPI sessions @ bf96600eb121e66749cf38140d0e6f1bcbf6fb36 (https://github.com/tiann/hapi/pull/2771)
- #2768 [CLEAN] feat(cli): list_peers marks what holds a session up, and inspect_peer lists the requests it waits on @ cfab68abdeeb86e20aefc7dfbe6bc4860bb07d3e (https://github.com/tiann/hapi/pull/2768)
- #2760 [CLEAN] fix(web): tell a failed conversation load from an empty one, cut pages that never come or were superseded @ 706ff0cb7e7e8a8b621392b55b64079e54331da4 (https://github.com/tiann/hapi/pull/2760)
- #2759 [CLEAN] fix(web): make REST writes and SSE recovery hold up on a weak line @ b77970e17b48a8e43bb4321088e90c087e04f34a (https://github.com/tiann/hapi/pull/2759)
- #2758 [CLEAN] fix(hub,cli): harden queued-message delivery, cancel probes, and CLI reconnects on weak networks @ 7ae04d88400bd5dbc60e348f6310b841bc4418eb (https://github.com/tiann/hapi/pull/2758)
- #2755 [draft] feat: bots keep the peer session tools while they are off for everyone else @ 90ea8c810428a544e7dd9ea3f9c3afce106b7233 (https://github.com/tiann/hapi/pull/2755)
- #2754 [CLEAN] feat: hub-wide setting to disable peer session tools @ 96c92fdb27f8fcc8d9c87816f68deb42a5a5fac7 (https://github.com/tiann/hapi/pull/2754)
- #2753 [draft] feat: a bot keeps its schedules across a pause; hapi task (part 6 of #2746, on #2614) @ 8d0c3ff44761b8fb592cc8fb5cd80360e6b6fe28 (https://github.com/tiann/hapi/pull/2753)
- #2751 [draft] feat(web): the bots section, the New bot dialog, and the ledger (part 5 of #2746) @ a5161641634c862b40a0882624408a0dafe0be09 (https://github.com/tiann/hapi/pull/2751)
- #2750 [draft] feat(cli): bot home chat, hapi item, hapi peer-answer, and prepare-bot-home (part 4 of #2746) @ 4fd6ab7e84fded7ccc2897e1c08449353c79e46f (https://github.com/tiann/hapi/pull/2750)
- #2749 [draft] feat(hub): bot service, ledger routes, needs-you, and delivery (part 3 of #2746) @ 1ac53b0811edcdf1e8acda48fe42bff52d3a1034 (https://github.com/tiann/hapi/pull/2749)
- #2741 [UNSTABLE] feat(cli): Cursor-only display_links MCP for unmangled URLs (re-cut #1564) @ 90768560fef8c2d7fc1e2f0dbbe4cd6f6d1fb1e2 (https://github.com/tiann/hapi/pull/2741)
- #2740 [CLEAN] feat(cli+hub): archive_peer MCP/CLI with live-work guard (#2020) @ 3f88a675128fcae20330581c18cf2c71e778d3e4 (https://github.com/tiann/hapi/pull/2740)
- #2739 [CLEAN] feat(cli,hub): search_peers beyond list_peers recency (re-cut #2010) @ 6b3c1918e3df654a7c2e5599fd8f5e9fdb5462eb (https://github.com/tiann/hapi/pull/2739)
- #2737 [CLEAN] feat(shared): optional peer-tool fields on citation steer helper @ d9ef5ba356d1a2f5f93ef6ce1a2e44de45a43393 (https://github.com/tiann/hapi/pull/2737)
- #2735 [CLEAN] feat(hub): work-graph open-loops query over work_ad status @ 6db0e1f5ea7ae895b562be1f7fd22a7f707960be (https://github.com/tiann/hapi/pull/2735)
- #2731 [CLEAN] feat(hub,web): end an SSE connection whose page stays hidden @ 9b0718b167687a8e1a796a75370f0bf9a6c75b60 (https://github.com/tiann/hapi/pull/2731)
- #2725 [DIRTY] feat(web): say of a message a stop left in the queue that it was not sent @ 243857828ccde1b0a21c37b17ed98689761ca46f (https://github.com/tiann/hapi/pull/2725)
- #2723 [DIRTY] feat(web): say at once that a session is being stopped, and follow it to its end @ 6b91353cdaafb7e5ecc7e2367a798d4d917875af (https://github.com/tiann/hapi/pull/2723)
- #2722 [DIRTY] feat(hub): force-stop for a session an abort did not stop @ afa25472dbbc1618b841b1eae2d5aa1e85b984df (https://github.com/tiann/hapi/pull/2722)
- #2721 [CLEAN] fix(agy): run always-proceed in agy's native auto mode @ f4e966788d103e09a363fb6bd4dbc97d4a076e67 (https://github.com/tiann/hapi/pull/2721)
- #2718 [DIRTY] fix(cursor): show terminal turns when a Cursor chat resumes over ACP @ de6c42c3f50d608fe4727401d49ba2aa600530b7 (https://github.com/tiann/hapi/pull/2718)
- #2717 [DIRTY] fix(cursor): keep one chat across terminal and remote handoffs @ f4b2c928a092aa8f61b9d08f22c81bc17335f5f3 (https://github.com/tiann/hapi/pull/2717)
- #2716 [CLEAN] fix(import): page local transcripts so large sessions can be imported @ 844d24a785494954d496c39a742eb0a559763594 (https://github.com/tiann/hapi/pull/2716)
- #2714 [CLEAN] fix(cli): stop cleanupAndExit exit-retry loop, cap log file size @ c5121b16736536b18422158b51399b52f10cdb94 (https://github.com/tiann/hapi/pull/2714)
- #2705 [CLEAN] fix(opencode): continue the same conversation after the ACP child dies @ 2e0e82b02da4de9c0594caed12445f4f8cff4341 (https://github.com/tiann/hapi/pull/2705)
- #2695 [DIRTY] feat(web): a side panel for scheduled sends and for messages sent while the agent works @ b886b092e25d7ecf2666ad1029dedf54990faa94 (https://github.com/tiann/hapi/pull/2695)
- #2684 [CLEAN] feat(web): choose Queue or Steer for one message from the Send button @ 4891489cc3b7d418236ffc7f9b880e9400be73a2 (https://github.com/tiann/hapi/pull/2684)
- #2678 [CLEAN] A cancel outlives the page, and the hub remembers it for a request of that message still on its way @ 68c38adf46347400175ab3e8af5eaddcfe9c22df (https://github.com/tiann/hapi/pull/2678)
- #2667 [DIRTY] feat(web): keep a message sent while the agent is working out of the thread @ 63856931893e5e06ff940ee73a5bd1cd5cc1c659 (https://github.com/tiann/hapi/pull/2667)
- #2666 [CLEAN] feat(web): show a sent message in the thread at once, with one on its way at a time @ a1583c6a2ccb30810182c51b8fcfb296fa392192 (https://github.com/tiann/hapi/pull/2666)
- #2661 [DIRTY] fix(web): preserve backslashes before dots in Windows paths in user messages @ ec519fe51731e5efebfb1566e123d7d21a1fc22d (https://github.com/tiann/hapi/pull/2661)
- #2659 [CLEAN] hub: generation-keyed durable live-work (#2658) @ 007a26829d6513259ede73868e3503533e843bac (https://github.com/tiann/hapi/pull/2659)
- #2654 [UNSTABLE] feat(ios): support Cloudflare Access–protected hubs @ 349fbc73ed41ec5847005d6f718ec2e8a23af181 (https://github.com/tiann/hapi/pull/2654)
- #2649 [CLEAN] feat(cursor): fork and rewind Cursor ACP chats from native store copies @ 73fde13484287048d452471b5e8155e40ed4d91d (https://github.com/tiann/hapi/pull/2649)
- #2647 [CLEAN] iOS: pick Cursor model variants from a submenu in live sessions @ 0d3f5a0157fafc7ce9a4790958ebc6b8a7edd781 (https://github.com/tiann/hapi/pull/2647)
- #2645 [CLEAN] feat(web): offer text attachments for long pastes @ e7b266d5ac846d94e781fb141943a1f4a70a8b75 (https://github.com/tiann/hapi/pull/2645)
- #2644 [UNSTABLE] Resume cross-host legacy Cursor sessions as ACP via the owning runner @ 40bf1e675f46f77b073a63d32c7ca6bec5174dab (https://github.com/tiann/hapi/pull/2644)
- #2631 [CLEAN] feat(cursor): display reported Cursor account quotas and billing-cycle reset @ 3aa980a73bd762f4e4cebed18e9803f87fb3555f (https://github.com/tiann/hapi/pull/2631)
- #2629 [UNSTABLE] feat: allow portable conversation branches to and from Cursor @ 3d93687553250f9b5022fc9582a14140710a7008 (https://github.com/tiann/hapi/pull/2629)
- #2628 [CLEAN] fix(cursor): confirm native permission changes before applying them @ 75f406fa343ee5c67dbe9db58dfdb4b5a9e00f44 (https://github.com/tiann/hapi/pull/2628)
- #2618 [DIRTY] feat(dsh): import existing DSH sessions from the runner's disk @ d6fb499fa9f371dcae42bd6d34e79b825078d7d3 (https://github.com/tiann/hapi/pull/2618)
- #2617 [DIRTY] feat(dsh): expose the reasoning-effort control for DSH sessions @ bcd51136fb094f96910ad8d91c75ab079aceb613 (https://github.com/tiann/hapi/pull/2617)
- #2615 [CLEAN] Offer repeat and queue tasks in the clock panel, with a task bar @ d379131e2d22fa77169da517a5e7f0a7d22e1156 (https://github.com/tiann/hapi/pull/2615)
- #2614 [CLEAN] Add session tasks: repeat and queue prompts the hub sends unattended @ afd174d7dc873df6d1c0523d01b6056dede105a8 (https://github.com/tiann/hapi/pull/2614)
- #2613 [CLEAN] Resume an inactive session when its scheduled message comes due @ 81f07a6adc44f40ae310301e745cd9041bf96e00 (https://github.com/tiann/hapi/pull/2613)
- #2612 [DIRTY] fix(cli): reopen Claude sessions after runner recovery @ 312f8b93ed266ab788e0660b8deb1c3989e75aeb (https://github.com/tiann/hapi/pull/2612)
- #2609 [CLEAN] Allow clearing a custom session name back to auto naming @ bb37fd8fd82f813a18900323b54e660e736c0ff3 (https://github.com/tiann/hapi/pull/2609)
- #2608 [UNSTABLE] feat: upload, delete and insert session files from the files panel @ d63f19c9ff9019a81770fd284771b466070a6be1 (https://github.com/tiann/hapi/pull/2608)
- #2601 [CLEAN] feat(web): persist composer text drafts in localStorage @ 658e72cec6e9cc93a36d6c7fc4768635e4852d85 (https://github.com/tiann/hapi/pull/2601)
- #2600 [DIRTY] fix(ios): refresh chat appearance after system theme changes @ 993a208290f0331f15d60894de99c8c339c6356f (https://github.com/tiann/hapi/pull/2600)
- #2599 [DIRTY] feat(hub): add QQ bot direct-message notifications @ 52694e5344dc7a2d0832ad7f8e9469df0bf5ad7a (https://github.com/tiann/hapi/pull/2599)
- #2598 [CLEAN] fix(web): stop autolinks at CJK punctuation and wrapping emphasis @ dfe1b4b5a0f2f4acca636f649b5a77645052030d (https://github.com/tiann/hapi/pull/2598)
- #2595 [CLEAN] fix(agy): place a lone unechoed Antigravity steer before its reply @ a580dffa797da1875da2ab9ed9ccf2e47f24eddb (https://github.com/tiann/hapi/pull/2595)
- #2590 [CLEAN] fix(cli): publish Kimi resume ids only after the native session confirms them @ 8d2b63e4ca601698b04fa0b16ee2055b183f520f (https://github.com/tiann/hapi/pull/2590)
- #2587 [CLEAN] feat(web): add optional mobile machine filter button @ 45fa1f2bf8240db12bb283989e8d387e27c64934 (https://github.com/tiann/hapi/pull/2587)
- #2569 [UNSTABLE] fix(pi): start and stop Pi correctly on native Windows @ f5fffb30d3fcd2a5dd5bd492cfa694985bb41b5f (https://github.com/tiann/hapi/pull/2569)
- #2563 [DIRTY] feat(agy): add local session import across shared, cli, hub, and web @ b2e39cc8d93126790f55baa7df88bead2a6498e7 (https://github.com/tiann/hapi/pull/2563)
- #2561 [DIRTY] fix(agy): settle background tasks across reattach, turn end, timeout, kill, and abort @ bd4424fbcbe663bbff56d720300fdf2a1c41a246 (https://github.com/tiann/hapi/pull/2561)
- #2550 [DIRTY] perf(web): route-level code splitting — cold-start eager JS -70% @ 620456fd0d464d49df7d7c9205bb3df9f178ed61 (https://github.com/tiann/hapi/pull/2550)
- #2549 [DIRTY] perf(web): seed the session detail from the list row for a 0-RTT first open @ 9b144a8c8b4bf523fb011a9bc92f1b01c297cc68 (https://github.com/tiann/hapi/pull/2549)
- #2547 [DIRTY] feat(hub,web,shared): opt-in developer-mode telemetry (interaction, diagnostics, performance) @ 1d7f25df33c9a559613d5b39daf40f6e6cd6977b (https://github.com/tiann/hapi/pull/2547)
- #2530 [DIRTY] feat(web): fold blocked lens into combined session list filters @ b08b31736ae3ab96f01b1a180214750bb2d2d69b (https://github.com/tiann/hapi/pull/2530)
- #2525 [DIRTY] feat(cli): hapi peer-tool — run peer MCP tools from the command line @ 88a554259ec53c5435445f1ee77777e7a75918de (https://github.com/tiann/hapi/pull/2525)
- #2520 [CLEAN] feat(web): surface blocked sessions in the session list (#1717) @ c20e6fc2ab9ebc4f7032a71c7b591ec4fe2bb5b4 (https://github.com/tiann/hapi/pull/2520)
- #2516 [UNSTABLE] perf(hub,shared,web): update session schedules without refetching the list @ ae8646878071b1bd911797a1f10759626fa22d7c (https://github.com/tiann/hapi/pull/2516)
- #2512 [DIRTY] feat(session): hibernate idle runner sessions and resume on demand @ 08a00516d7322d56b6fd4af948bbf939576414ae (https://github.com/tiann/hapi/pull/2512)
- #2511 [DIRTY] fix(codex): coalesce history replay metadata writes @ 2e348132fe8c5826e6b36d005db20e341f804681 (https://github.com/tiann/hapi/pull/2511)
- #2507 [DIRTY] feat(codex): support catalog-gated Ultrafast service tier @ 5c88f005ccafe8e42319c75620f75e289c2f484e (https://github.com/tiann/hapi/pull/2507)
- #2503 [DIRTY] feat(web,hub): auto-clean outdated static caches on version change @ 075f504fd8a71dac8d5873aaa206e48b2c53da2f (https://github.com/tiann/hapi/pull/2503)
- #2500 [CLEAN] fix(cli,web): acknowledge Codex question answers immediately @ a9317b01bca87e28e810b634ce477d9a4f95b066 (https://github.com/tiann/hapi/pull/2500)
- #2499 [UNSTABLE] fix(opencode): track questions by ACP request lifetime @ 2bcbf05b03d8564a5e84fcfb31c1ba9c11349d1f (https://github.com/tiann/hapi/pull/2499)
- #2495 [DIRTY] feat(cli): a claude stop parks the queue instead of auto-sending it @ 78367ac7db8d848fdbbdf76e0df54f610690d525 (https://github.com/tiann/hapi/pull/2495)
- #2494 [CLEAN] fix(web): make session re-entry non-destructive (keep the loaded window, never paint tool-only blanks) @ 851f3a05aafb226ad685a155a4ffc26626bed3bb (https://github.com/tiann/hapi/pull/2494)
- #2476 [DIRTY] perf(web): shrink cold bundle, SW precache, and defer voice/terminal chunks @ 1af0c9d0822fed3a547409cbcd69436bde43aa95 (https://github.com/tiann/hapi/pull/2476)
- #2475 [CLEAN] feat(hub,web): add a send-now affordance for abort-stranded queued messages @ 5fe1b3e55e595772281f9edc63f26da76f4b9ff2 (https://github.com/tiann/hapi/pull/2475)
- #2469 [DIRTY] fix(hub): settle tool-call rows when their result arrives + memoize tool-call upsert lookback @ caffb21222770d9c29f766a49dba913540792175 (https://github.com/tiann/hapi/pull/2469)
- #2467 [DIRTY] perf(web): streaming tail-append fast path + memoized message rows @ e5f5ac96d0d45173f355ae4d6c16844917ba866f (https://github.com/tiann/hapi/pull/2467)
- #2466 [DIRTY] feat(cli,web): real-time Claude sessions — partial-message streaming + goal frame forwarding @ 6cc4b1581ceb08117fe7920d084fe08a534b9e92 (https://github.com/tiann/hapi/pull/2466)
- #2465 [CLEAN] fix(web): survive SSE drops — heartbeat 60s, backoff reset on slow handshake, visibility refetch, message failover + session tail fallback @ 13675a1ec7e99590ed1350c0dfd2e429745c6af1 (https://github.com/tiann/hapi/pull/2465)
- #2463 [CLEAN] fix(hub): partition SSE replay ring buffer with a byte budget for message events @ 4d2cd46da9a4c91ec4caf22b01be7eaa6cf608c2 (https://github.com/tiann/hapi/pull/2463)
- #2462 [DIRTY] fix(web): a one-second dwell marks an open session read @ b3879e482f3557009f3d9ffc3abf8530d5749654 (https://github.com/tiann/hapi/pull/2462)
- #2461 [DIRTY] fix(web): end the residual fling when a user-intent older page lands @ e0f55c2d3060ac7c3cd417d0fc54c62528691691 (https://github.com/tiann/hapi/pull/2461)
- #2459 [CLEAN] fix(cli): send ready only when no input is pending @ 02b1739491269b2cf8dcd0ab158477c393ab3c53 (https://github.com/tiann/hapi/pull/2459)
- #2458 [DIRTY] feat(web,hub): link parent-child sessions and inspect live subagents @ 941175c32132d3b9961add33e2db63997100d45a (https://github.com/tiann/hapi/pull/2458)
- #2450 [DIRTY] feat(web): compact session rows + presence badge toggles as list view preferences @ e06cccfc0bd15834c96dab623229ee9b143af758 (https://github.com/tiann/hapi/pull/2450)
- #2444 [CLEAN] fix: unwrap local file:/// links in markdown and add bounded disk snapshot cache for generated media @ 43681f9be557e642b8a8dd0cb95e861c5e530cac (https://github.com/tiann/hapi/pull/2444)
- #2413 [DIRTY] fix(web): auto-load chat history when switching sessions in concise view @ a429e5011abcec7257d54aadb375c22815a7ea41 (https://github.com/tiann/hapi/pull/2413)
- #2411 [CLEAN] feat(web,cli): improve Markdown image failure states and retry loading @ 0bb81b388b47ce1543b1df9aa774cf258494ce46 (https://github.com/tiann/hapi/pull/2411)
- #2385 [DIRTY] fix(acp): correlate request_permission with drained tool calls, handle config_option_update, extract tool-result images @ af21957e8c8fb7b708087e1caec5099ab7efd90c (https://github.com/tiann/hapi/pull/2385)
- #2384 [DIRTY] feat(cli): ask_user_question over the hapi MCP bridge — interactive cards on every client @ af6eab1888a3d053f62d9fe78050f4e1abb55d07 (https://github.com/tiann/hapi/pull/2384)
- #2382 [DIRTY] feat(cli): demote agent session scheduling so load storms cannot starve the runner @ caa6d56242bd524fb63a49c63c3b4aefd206b7be (https://github.com/tiann/hapi/pull/2382)
- #2381 [DIRTY] feat(runner): external liveness watchdog heals frozen event loops @ 166fad2cdc779f57ed659919372acf02bd0462de (https://github.com/tiann/hapi/pull/2381)
- #2342 [CLEAN] perf(hub): index uninvoked local message lookup @ 23432b3ea8a39d21ad3f86fffeaa003b7aa8050b (https://github.com/tiann/hapi/pull/2342)
- #2329 [DIRTY] feat(cli): add Berry Agent flavor over ACP @ d606c7bac741f2a0dd053db5cffacd622ea6028e (https://github.com/tiann/hapi/pull/2329)
- #2320 [DIRTY] feat(cli): add Hermes agent flavor over ACP @ e0085d041c85fa44405695134eab080f64ae4fa6 (https://github.com/tiann/hapi/pull/2320)
- #2317 [DIRTY] feat(hub): per-turn title fallback for flavors without native rename tools @ 42ad831e0bf1dc631ad2b31d6afaab0cc9021245 (https://github.com/tiann/hapi/pull/2317)
- #2316 [DIRTY] fix(hub): page title conversation collection past tool-noise windows @ fe4263d511c0564687a26278e04d4065b3e536bc (https://github.com/tiann/hapi/pull/2316)
- #2302 [DIRTY] feat(hub): watchdog that force-reconnects runners wedged at the app layer @ e1aef307a40ee4266b5683ee9edc9c9446c1666a (https://github.com/tiann/hapi/pull/2302)
- #2251 [DIRTY] feat(peer): attribute handoffs and resolve durable agentSessionId @ e780831f43152df3091bf36c774ff6e15d7b9383 (https://github.com/tiann/hapi/pull/2251)
- #2236 [draft] feat(pi): share native terminal sessions with HAPI @ a62a828c472bc85df15d3c433f4f401bbcdb1220 (https://github.com/tiann/hapi/pull/2236)
- #2182 [DIRTY] feat(android): streaming dictation with deepgram realtime transcription @ ee20bc9cfb7bfe584ad23427ccaf3cc15d3df302 (https://github.com/tiann/hapi/pull/2182)
- #2168 [DIRTY] feat(web): remember project group expansion across reloads @ d17463aa292d05a3c443915c01e30a8c78bb3234 (https://github.com/tiann/hapi/pull/2168)
- #2151 [DIRTY] feat(android): Pi session import (list + dialog + continue-now) @ f3c39e2a58a91a8a0c2295104c02727594507b91 (https://github.com/tiann/hapi/pull/2151)
- #2150 [DIRTY] feat(android): Codex duplicate-merge confirm + archive/restart @ fe57b0e78d4d427b2e3fa6ee5dfb5c620d71d594 (https://github.com/tiann/hapi/pull/2150)
- #2149 [DIRTY] feat(android): Codex session import (sync dialog + inline history) @ 873b4828e52972bcb453c375894d2ded44e57eb1 (https://github.com/tiann/hapi/pull/2149)
- #2147 [CLEAN] feat: Boards — track and create GitHub work without leaving HAPI @ 9e0e37749ea48a0f583c6f4d3a562e50078dea55 (https://github.com/tiann/hapi/pull/2147)
- #2117 [DIRTY] feat(web): add opt-in local search history @ 943833257d278f6c9bf957a910c9c696a5632116 (https://github.com/tiann/hapi/pull/2117)
- #2093 [DIRTY] feat(web): add project session sorting options @ 9e93fae2c957d54058cac4c90f5171bb6d0c82c9 (https://github.com/tiann/hapi/pull/2093)
- #2092 [DIRTY] fix(codex): restore Web Rewind for shared sessions @ 7b0ef7d92b8323fae6d7f60735f480d9f123dc8a (https://github.com/tiann/hapi/pull/2092)
- #2076 [DIRTY] fix(cli): stream Claude and Codex assistant text @ 1f87080bb392a6c1874389e62f6fc91c25faa4df (https://github.com/tiann/hapi/pull/2076)
- #2074 [DIRTY] feat(hub): notify external channels when sessions need attention @ 88710df03aa8cb29265fe217af8d243f6f07da1a (https://github.com/tiann/hapi/pull/2074)
- #2051 [DIRTY] fix(codex): allow explicit resolution of indeterminate delivery blocking forks @ bba09a20ce6fca604e9fd398a25aeaae53fc981b (https://github.com/tiann/hapi/pull/2051)
- #2048 [draft] Fix blank chats behind hidden history pages @ 44a4a35aca386222b6e7b6d578a253bcea9fb91c (https://github.com/tiann/hapi/pull/2048)
- #2047 [draft] Add agent self-archive and peer archive tools @ 7a04c6f6c3a29760a1790be2b48265f4f88f5297 (https://github.com/tiann/hapi/pull/2047)
- #2043 [DIRTY] feat(dsh): permission modes via the shared ACP permission bridge @ 03f91d337e9b5241c68887664e0dc714ea4968d4 (https://github.com/tiann/hapi/pull/2043)
- #2036 [DIRTY] fix(codex): stabilize cold restore and deduplicate history acknowledgements @ fb78d3a3ed15e761ccdfcdf15bb93303132efb73 (https://github.com/tiann/hapi/pull/2036)
- #2035 [DIRTY] fix(runner): prevent Windows process probes from blocking session lifecycle @ 3c5e62034f9e12feff9ce4ecaa9028b080bab15b (https://github.com/tiann/hapi/pull/2035)
- #2029 [DIRTY] ci(android): publish debug APK artifacts and allow manual builds @ da13057e29e746eacda6ede4212da5f720df7775 (https://github.com/tiann/hapi/pull/2029)
- #2018 [DIRTY] feat(web): scroll the selected session row into view on navigation @ 1156d2822374fad7bdb2b33eec5830b94d29d0b5 (https://github.com/tiann/hapi/pull/2018)
- #2005 [DIRTY] fix(hub): reap machine-spawn stubs that never booted @ 66f86f420ca91e976a029d3d2d4a57fd3f75e3bd (https://github.com/tiann/hapi/pull/2005)
- #2001 [DIRTY] feat(android): add Wear OS companion module (:wear) @ 9b7eb0f1432f1a8a26c470856c2340adea19c53b (https://github.com/tiann/hapi/pull/2001)
- #1997 [DIRTY] feat(cli): cap live sessions at a configurable default of 20 @ 894990aea1e1f8c63152d50bef03449c2fbe70d0 (https://github.com/tiann/hapi/pull/1997)
- #1994 [DIRTY] fix(codex): preserve explicit permissions during shared startup @ f05680a06b54722594ede61558658f0be68cbf92 (https://github.com/tiann/hapi/pull/1994)
- #1990 [DIRTY] feat(web): labeled dual-pole sliders for settings binary rows @ 9d2a9fa720e10bebf977ace14f0d60e81cb4d47a (https://github.com/tiann/hapi/pull/1990)
- #1988 [CLEAN] feat(auth): support optional Cloudflare Access web sign-in @ bef5cce1f409204df2f3744a3b676a9d47725d5a (https://github.com/tiann/hapi/pull/1988)
- #1987 [UNSTABLE] docs: link to HAPI Chat for VS Code @ 7600dfee702b277d3bdd9b5614ce0560cf999524 (https://github.com/tiann/hapi/pull/1987)
- #1980 [DIRTY] fix(web): keep iPhone PWA session toolbar below blurred strip @ 997fcf4997387a97a9c938291ce89298ed677149 (https://github.com/tiann/hapi/pull/1980)
- #1976 [CLEAN] feat(hub,cli,web): opt-in per-turn session title updates @ bb7afd9e2ab04221226d5e466b9d1e65e832a10c (https://github.com/tiann/hapi/pull/1976)
- #1972 [DIRTY] fix(web): route hardcoded UI strings through i18n @ e35f2c3f536b346dfb7a215d6af2d69fc23d82ff (https://github.com/tiann/hapi/pull/1972)
- #1961 [DIRTY] feat(hub): localize Telegram and web-push notifications @ 702e0abed28dfba042e398f7800387ef6659db15 (https://github.com/tiann/hapi/pull/1961)
- #1955 [DIRTY] fix(web): allow retrying failed abort requests @ 58faa21e6420662ec8a306944b3aafd562992385 (https://github.com/tiann/hapi/pull/1955)
- #1953 [DIRTY] fix(cli): doctor fails closed on Cursor HAPI MCP invoke path @ 1055c70b4ce24f7de787df3150fdd9a4b2f76113 (https://github.com/tiann/hapi/pull/1953)
- #1946 [DIRTY] fix(hub): map engine RPC failures to typed statuses (resume/reopen/archive/paths/pi-models) @ 1d56f7c96bf3de71dd770cf9525f477fc63a324c (https://github.com/tiann/hapi/pull/1946)
- #1944 [DIRTY] fix(web): keepalive-idle indicators in the sidebar and retirement of lost subagent traces @ 530ce5982ba7eb50575ebb34f359d3ce6a7580e8 (https://github.com/tiann/hapi/pull/1944)
- #1942 [DIRTY] fix(hub): make keepalive-idle reconciliation robust against metadata churn, replays and retries @ 971b11c8070fc9caa1a2aca695a90898edb4f906 (https://github.com/tiann/hapi/pull/1942)
- #1934 [DIRTY] fix(cli,hub): refuse Claude resume id overwrite and probe transcripts @ 6ea0bd703b29953f6c2ab87fb22306f9097d0b2a (https://github.com/tiann/hapi/pull/1934)
- #1921 [DIRTY] fix(hub): typed errors for undeliverable permission answers and aborts @ 8ae040618997de85f55d165671d9cafd5f5ebae5 (https://github.com/tiann/hapi/pull/1921)
- #1892 [CLEAN] fix(spawn-peer): treat permissionMode default as omit so stock yolo wins @ ff9bef872b3bb2161346186cb8405bd8c189cd8b (https://github.com/tiann/hapi/pull/1892)
- #1890 [CLEAN] fix(cli): bound path-policy symlink resolution with a deadline @ 03ee6edffd17998fa9789c93f1364c8e08df584b (https://github.com/tiann/hapi/pull/1890)
- #1889 [DIRTY] fix(hub): treat message traffic as session liveness evidence @ c14373464eddbcfd653287291dcf481c8af005a9 (https://github.com/tiann/hapi/pull/1889)
- #1886 [DIRTY] perf(hub,cli): stop unbounded session-history loads @ e45c382577bce06866e3555244122e88837ba240 (https://github.com/tiann/hapi/pull/1886)
- #1885 [DIRTY] fix(hub): repair hub URLs/CORS origins and accept same-host handshakes @ d5b78a3e33fbb217cdad46366a5eee3217796863 (https://github.com/tiann/hapi/pull/1885)
- #1881 [CLEAN] Nudge runner to reconnect idle session sockets when messages arrive @ 2cabd57ec60ff3841aa32cb8e818397b35de78df (https://github.com/tiann/hapi/pull/1881)
- #1879 [DIRTY] feat(cli): honor standard proxy env vars for hub egress @ 04a7489036e6c837f680cc93288988a3cb139ddf (https://github.com/tiann/hapi/pull/1879)
- #1878 [DIRTY] hub: keep sessions online while the runner still sees a live agent process @ c1fc4164e01cedb1d556906cf2df22dcce253055 (https://github.com/tiann/hapi/pull/1878)
- #1871 [DIRTY] feat(web): group action menu with pin, rename, and copy path @ 90361a589d0b9e8ce4cea733bf336f6c99a848c1 (https://github.com/tiann/hapi/pull/1871)
- #1867 [DIRTY] fix(cli): stamp test hub with HAPI_TEST_MARKER for orphan reap @ 50cfa158ac51ff3ca64b63096b977a01cce8c48a (https://github.com/tiann/hapi/pull/1867)
- #1849 [DIRTY] fix(hub): generate fork titles with the configured title provider @ a5af99bc864417b518fb46d50b400f5bcdf4816b (https://github.com/tiann/hapi/pull/1849)
- #1793 [DIRTY] feat(web): absolute datetime tooltips on relative ages @ a2f8f3a8298ea4a82c08d721696027c9a6a0e415 (https://github.com/tiann/hapi/pull/1793)
- #1791 [DIRTY] feat(web): add bilingual release history to Settings > About @ 2a5640d49b8d0bc1caa29018e7f44e7ce82707fd (https://github.com/tiann/hapi/pull/1791)
- #1788 [DIRTY] feat(web): expose agent quota queries in settings and context display @ d7563e0f1a8747e5d279feada5ebb2025a019f38 (https://github.com/tiann/hapi/pull/1788)
- #1762 [draft] feat(web): in-session message content search @ 30b531a4f494b1df058f14e75e3d04e2318e471c (https://github.com/tiann/hapi/pull/1762)
- #1758 [DIRTY] feat(web): add pin-in-progress session layout modes @ e0d28ca185283e826dc872c3e526a6ce063ab2b1 (https://github.com/tiann/hapi/pull/1758)
- #1753 [CLEAN] fix(runner): reject a spawn model missing from the machine's catalog @ d5fa8963fa91b825a04af6532a9d870dbd466088 (https://github.com/tiann/hapi/pull/1753)
- #1738 [DIRTY] fix(hub): capture AGENT_NOTIFY_SUMMARY from peer user-role deliveries @ 5a695fbd1bd367fe15835f9f9742cc37fe9fc160 (https://github.com/tiann/hapi/pull/1738)
- #1729 [CLEAN] fix(web): Enter inserts newline when composer is expanded @ f04288cacaae35ee2c50b381bc4db5604eb03f80 (https://github.com/tiann/hapi/pull/1729)
- #1718 [DIRTY] fix(web,hub): friendly file preview when session CLI is offline @ 4bd39ff866aa40f4d0eae4bb69cffcfeb60f5063 (https://github.com/tiann/hapi/pull/1718)
- #1715 [DIRTY] fix(pi,agents): tool-result images + provider-qualified set-session-config + live model catalogs @ 8eea473175ea5b94f2d29fd19bffbfaeb93e9dbd (https://github.com/tiann/hapi/pull/1715)
- #1714 [DIRTY] feat(codex): select provider profiles for web sessions @ a227310e3e7438b5940089748367339d060536b1 (https://github.com/tiann/hapi/pull/1714)
- #1711 [CLEAN] feat(web): make detail headers horizontally scrollable @ 6fc0f99f2116231d3753703883cafd20687fe53c (https://github.com/tiann/hapi/pull/1711)
- #1704 [CLEAN] feat(web): add independent session header Agent icon toggle @ 6173098bb0046cffc6bb53dded1a4bab9697838e (https://github.com/tiann/hapi/pull/1704)
- #1702 [CLEAN] fix(web): debounce and cancel stale file searches @ 2305ea9c82c5c544e3ee3156cd13251724803e6b (https://github.com/tiann/hapi/pull/1702)
- #1695 [CLEAN] feat(web): add fullscreen preview for shared turns @ 1477c9ae3f06e75caf883cb7b0c76f6cdc893338 (https://github.com/tiann/hapi/pull/1695)
- #1693 [DIRTY] feat(web): add fullscreen table preview and export actions @ 4350940f48926652441da58471fe21a375af22d6 (https://github.com/tiann/hapi/pull/1693)
- #1692 [DIRTY] feat(agent): add provider-specific agent detail inventories @ 250703615e42d63b9dd56984dfe6b08b019bdbe1 (https://github.com/tiann/hapi/pull/1692)
- #1684 [DIRTY] feat(attachments): persist original attachments in Hub @ 78daf57952cb99ce9bf9174b624b881a36668e0d (https://github.com/tiann/hapi/pull/1684)
- #1683 [DIRTY] feat(hub): add generic webhook notification channel @ 08fa9726e8d0dce5a5a263987fb54cb2ce649d21 (https://github.com/tiann/hapi/pull/1683)
- #1660 [DIRTY] fix(web): support RMB symbol aliases for skill autocomplete @ 761becdc3ffe30b3e8267c24dd8874cac295fc3a (https://github.com/tiann/hapi/pull/1660)
- #1659 [DIRTY] feat(web): add frontend composer history for loaded session messages @ 55e090a9736a90f36d3fed0a2f7283d9bb808ec7 (https://github.com/tiann/hapi/pull/1659)
- #1657 [DIRTY] fix(web): improve deferred generated-file download controls @ 7021088a91f8bf2100f34e27c4ae2cf4e21b3bcf (https://github.com/tiann/hapi/pull/1657)
- #1640 [DIRTY] feat: add lightweight shared Agent Studios @ b86a3b6c16c90ab80636a99f07ae9ca58bc129a4 (https://github.com/tiann/hapi/pull/1640)
- #1637 [DIRTY] feat(web): add desktop session sidebar toggle @ c5ecedd963a9fadd97060f3dcc5c32ba6750783c (https://github.com/tiann/hapi/pull/1637)
- #1621 [DIRTY] fix(sessions): make title generation discoverable @ 39d07578744a930f6a1cb08aa1a94a3593b0a58d (https://github.com/tiann/hapi/pull/1621)
- #1620 [DIRTY] fix(web): coalesce symlink path spellings in session list groups @ 72bd413a1c90a67f55e568c5b1097c3f8c46a8bd (https://github.com/tiann/hapi/pull/1620)
- #1615 [CLEAN] feat(hub): add optional WxPusher completion notifications @ 1bfc81e569287b847a508053440199a1f5c17218 (https://github.com/tiann/hapi/pull/1615)
- #1614 [DIRTY] Make web terminals persistent and attachable @ 64770fb335544e95bbbc549c55e3d587b428d8d0 (https://github.com/tiann/hapi/pull/1614)
- #1613 [DIRTY] fix(cursor): isolate HAPI MCP overlay to project mcp.json @ 957a3d00a110de0ecfda509d1ca458acfe43b9ed (https://github.com/tiann/hapi/pull/1613)
- #1611 [DIRTY] fix(scratchlist): persist manual ordering and improve draft actions @ 4438644944bb96f73455fdc21c098e9a1db19850 (https://github.com/tiann/hapi/pull/1611)
- #1581 [DIRTY] fix(web): clear stale drafts after delayed queued sends @ bf601f9c494993287db218240fae349fa7c11d50 (https://github.com/tiann/hapi/pull/1581)
- #1567 [DIRTY] feat: add Reasonix ACP integration @ aa7fdf0f5bfbacf811cf745409ae7aacb9c84bc3 (https://github.com/tiann/hapi/pull/1567)
- #1528 [DIRTY] fix(hub): make session timeout and reconnect state durable and consistent @ 3517c527077d71033ec3782185ca4cf6d280d0f4 (https://github.com/tiann/hapi/pull/1528)
- #1527 [DIRTY] feat(cli): survive terminal hangup by switching the session to remote mode @ 597c28d6bcb5dd2fc8938197d60e5dea9d327821 (https://github.com/tiann/hapi/pull/1527)
- #1523 [DIRTY] fix(web): unify agent task status presentation @ 7ecfcf16137ab05cce095ab105c30ae47ae096e0 (https://github.com/tiann/hapi/pull/1523)
- #1517 [DIRTY] Fix Telegram Mini App polish and file tree state @ d9767f92f0beb3a245ed2329030126441676e8e0 (https://github.com/tiann/hapi/pull/1517)
- #1447 [DIRTY] feat(web): add separate option to pin active sessions @ 19daba6f54b3bc99d4645dd3be25cdc6d2be7b4b (https://github.com/tiann/hapi/pull/1447)
- #1418 [CLEAN] feat(web): drag sessions into composer mentions @ fdcf6a6daa0b6e9dd0bacc4357aace0eb5270f01 (https://github.com/tiann/hapi/pull/1418)
- #1360 [DIRTY] feat: add notification preferences and customizable web push copy @ b9c9975ae1afa1455385fdd69509c3f8c169c728 (https://github.com/tiann/hapi/pull/1360)
- #1309 [draft] feat(web): customize session list toolbar @ 01a98c4efd4ddcfb0b8278c936ddd346f7e30936 (https://github.com/tiann/hapi/pull/1309)
- #1257 [DIRTY] fix(web): budget subagent messages separately from top-level history @ 6957978424f74209dca9295699137179282e80ad (https://github.com/tiann/hapi/pull/1257)
- #1242 [DIRTY] feat(web): show status and platform on the machines settings page @ 2c7a46f98f49a23e638f5188a6960ddc937cade3 (https://github.com/tiann/hapi/pull/1242)
- #1212 [DIRTY] feat(web): quote selected text from a message into the composer @ 93d8678da8535c3a812e166f43961c1c4ff50f92 (https://github.com/tiann/hapi/pull/1212)
- #1193 [draft] feat(codex): support app-server profile configuration @ 999f1d1170d382cc4fd5e5fdf6e0a6ab4a0bf65f (https://github.com/tiann/hapi/pull/1193)
- #1188 [DIRTY] fix(cli): run SDK metadata extraction in a temp cwd @ 1f23f857e4173a25f969879ef139487ec1c9955e (https://github.com/tiann/hapi/pull/1188)
- #1158 [CLEAN] fix(web): unify session header display labels @ b00e39794e707d3bdbd6ab1029b5a6576b3cf985 (https://github.com/tiann/hapi/pull/1158)
- #1093 [DIRTY] feat(web): add assistant response navigation @ 497c260dd7fe2f5f84b32fa01fcbe4e4e6a1310c (https://github.com/tiann/hapi/pull/1093)
- #1092 [DIRTY] feat(workspace): add scoped file and Git controls @ 4427e6e08b2fed4429c793af2841f7f47fb70bac (https://github.com/tiann/hapi/pull/1092)
- #1091 [DIRTY] feat(providers): add managed agent API profiles @ 0cf0d70310e9c58c5a41509793260a003822a9b4 (https://github.com/tiann/hapi/pull/1091)
- #1054 [DIRTY] fix(web): local-mode permission UX + stop OpenCode 500 spam @ 9cbe9b1fa24edec152bb610e0b1049930c723432 (https://github.com/tiann/hapi/pull/1054)
- #553 [DIRTY] feat(hub): add WeCom bot push notification channel @ 6e3da463f4fb213afc6a95d3005232e647f39ec6 (https://github.com/tiann/hapi/pull/553)
- #394 [DIRTY] feat(claude): sync Claude Code session title to HAPI web UI @ fb5f201ec230e0b7abdc15dcf26483d67a56a1be (https://github.com/tiann/hapi/pull/394)

## Required decisions

Record every open PR as carry, defer, or drop with its reviewed SHA before rebuilding.
Normal carries require ready CI/merge state, clear maintainer signal, latest-head HAPI Bot no-findings, proportional or evidenced scope, and preserved or accepted behavior.
Personal PRs authored by swear01 are auto-carry; record and report every failed quality rule after integration.
Official upstream is authoritative; upstreamed PRs are accepted and are not replayed.

## Fork-only fixes

Five of the six iOS/Android fixes recorded in the `v0.37.2.1` audit are carried forward as regenerate/overlay patches: `acd1c5c95`, `1268a7d84`, `8abdbb311`, `7e9459589`, `633db2142`. All five applied to `v0.37.3` without conflict. The sixth, `64c50abcd` (Android non-BMP percent-decoding), merged upstream as `#2814` (`06bd239c3`) and is in the base, so it is dropped (`upstreamed-pr-2814`).

One fix is new since `v0.37.2.1`:

- `1e78a82db` fix(web): keep the per-directory new-session button visible
  - Origin: upstream `8e4253386` (in `v0.37.1`) changed the project-row "+" to `opacity-0 group-hover/project:opacity-100`. Tailwind v4 emits hover variants only under `@media (hover: hover)`, so touch devices never reveal it. `v0.37.3` still has that class.
  - Review: fork PR https://github.com/swear01/hapi/pull/78, Swear Review full review at `1e78a82` with 0 findings; fork CI green on that head.
  - Verified: `bun run typecheck` in `web`; `bunx vitest run src/components/SessionList` (17 files, 298 tests) on the `v0.37.2.1` tree, and the full gates below on this tree. Not checked in a browser.
  - Upstream: issue https://github.com/tiann/hapi/issues/2818 and PR https://github.com/tiann/hapi/pull/2819. The upstream PR shows the button at rest on touch devices only and keeps desktop hover-reveal; the overlay shows it at rest everywhere, as before `8e4253386`. `pr-2819` is recorded as `defer` for that reason.

## Audited selection summary (v0.37.3.1)

Upstream-first rebuild on official `v0.37.3` (`12f090e00f937ff0e7860ad85b97273e20645bae`), published 2026-12-07T09:09Z. Every fork commit of the previous `origin/main` (`5c0b951aa80bd0aae20642b3981e8ed63af97188`) is accounted for in `manifest.tsv`.

### Changes against the v0.37.2.1 selection

- **Integrated upstream, not replayed (2)**: `#2630` (`c0d763097`; the previous carry `f3bd67229` was patch-identical) and `#2814` (`06bd239c3`; previous overlay `64c50abcd`).
- **`#2342` refreshed** from `25d43a9acf1e243fa8d0e90e6049cfa4fe7249e7` to `23432b3ea8a39d21ad3f86fffeaa003b7aa8050b`. The new head only merges upstream `main`; the carried patch is that head's diff against its merge base `a83abc12e`. No exact-head review exists for the new head (`PERSONAL_PR_POLICY_EXCEPTION`).
- **Unchanged-head carries (12)**: `#1158`, `#1695`, `#1702`, `#1711`, `#1729`, `#2444`, `#2459`, `#2631`, `#2647`, `#2649`, `#2735`, `#2737`. Each previous carry commit cherry-picked onto `v0.37.3` without conflict. Re-checked on 2026-12-07: no head change and no new maintainer or bot activity on any of them since the `v0.37.2.1` audit.
- **New overlay**: `1e78a82db` (above).
- **Integration repair, `755b7b953` regenerated** (maintained v38 database reconcile): upstream moved `SCHEMA_VERSION` to `39`, so a database at schema 38 no longer reaches the `currentVersion === SCHEMA_VERSION` branch where the overlay used to repeat `migrateFromV36ToV37()` and `migrateFromV37ToV38()`. The two idempotent steps now run inside step `38` of the migration ladder, before `migrateFromV38ToV39()`, and are removed from the current-version branch. The overlay's test now expects the v38 to v39 migration log and `user_version = 39`.
- **Version**: one regenerated version patch (`0.37.3` to `0.37.3.1`); the `0.37.2.1` version patch is not replayed.

### Personal PR exceptions

`PERSONAL_PR_POLICY_EXCEPTION` (4): `#2342` (above), `#2631`, `#2647`, `#2649` (unchanged heads; fork Codex reviews `#69`-`#71` as recorded for `v0.37.2.1`).

### Open PR set against the v0.37.2.1 audit

- **Unchanged head**: decisions inherited.
- **Head moved**: `#2342` (carry, above); every other moved head was `defer` and stays `defer`.
- **New**: all `defer`. `#2813`, `#2815`, `#2816` are the upstream submissions of fork-only iOS fixes that already ship as overlays (`#2813` is patch-identical to `acd1c5c95`; `#2815` and `#2816` differ in form from the overlays). `#2819` is described above. `#2821` (Cursor stream-drop retry) and the remaining new PRs were opened after the `v0.37.2.1` audit and were not evaluated.
- **Policy exclusions**: unchanged. Antigravity follow-ups `#2561`, `#2563`, `#2595` stay `drop`.

### Database and deployment

Hub schema version goes from `38` to `39`: upstream `c0dca3f4e` adds the `session_receipts` table. Upstream documents the step as idempotent with rollback `DROP TABLE session_receipts; PRAGMA user_version = 38;`. Take a verified backup of the hub database before upgrading; a `v0.37.2.1` hub cannot open a schema 39 database.

### Verification

Run locally on `0ae363330d3be64b6b2df161d3528ec1bf0e71c1` (the tree before the release notes and release records were added), Bun 1.4.4, macOS; all passed:

- `bun install --frozen-lockfile`
- `bun typecheck`
- `bun run test`
- `python3 -m unittest discover -s tools/maintenance/tests -p 'test_*.py'` (45 tests)
- `bun run test:e2e -- terminal-wrap-fidelity.spec.ts composer-copy.spec.ts` (7 passed)
- `bun run test:cli:integration` (16 passed, 10 skipped)
- `bun test src/store` in `hub` after the reconcile repair (361 tests)

Not run locally: Android and iOS native builds and tests, and the hub migration against a copy of the production database. The native suites run in fork CI on the release PR and on exact `main`; the database rehearsal is a deployment step.
