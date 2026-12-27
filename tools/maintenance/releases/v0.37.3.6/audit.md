# HAPI maintained release audit

Previous maintained release: v0.37.3.5

Official release: v0.37.3

Personal PR owner: swear01

Origin main: b0db1b5d8e4271547e07bfa06a4553359c11ea1b
Upstream main: bea661caae6d85f302b5b90e88cb81a5f8c915fe

## Fork-only commits

- b0db1b5d8e4271547e07bfa06a4553359c11ea1b Record the v0.37.3.5 maintained release
- eb3febad92426234b1eb6f93b2b4af02e912529f Retain the pinned previous release records
- 7fbb87c2b6d82089f10765f5717acb6bfca39d7c docs: describe changes in the 0.37.3.5 maintenance release
- a0344136e974a09f74d46711b07995eb054442d9 Set maintenance version to 0.37.3.5
- da9184dcff935daf155a02d3da91edefd4e98554 fix(grok): list one Grok Build choice in the web picker
- c4eb95235fa39720c848087399dfcaa087192396 feat(grok): show one Grok Build choice when unified Grok replaced Cursor
- 1da1f4547dbfbaa9e38755b9b8e14511f1b49e94 fix(grok): prefer unified Grok Build for new HAPI sessions
- 59daca97b7e935dd9cf3afc0dfa2f2289d940d2f Carry upstream PR #2856: fix(web): avoid autolinking bare filenames
- 754317d38b43b642d915d517e0bb9604f98a679a Carry upstream PR #2855: fix(web): respect manual pinned section collapse
- caaf673e7cefce944ff9bcd15de081ab863a40a7 Carry upstream PR #2854: feat(cli,shared): preserve Claude user uuid/parentUuid in projection meta
- 651dac185ef83f0f4441cac26680acfa42f90fe9 Carry upstream PR #2628: fix(cursor): confirm native permission changes before applying them
- 2bf64320bf3b135001833d81874e72116ea70a56 Carry upstream PR #2868: fix(agy): report the model agy acp runs when none was requested
- 19a97f4c518c1ce4f9917415a07ad4bf80ef596d Carry upstream PR #2858: feat(agy): expose HAPI peer tools on Antigravity ACP sessions
- 716dccc2da177cef6952c3106f49c112922a4250 Carry upstream PR #2629: feat: allow portable conversation branches to and from Cursor
- a4643e561ccfe55e5abe4cda0ae7f744ceaf6c37 fix(ios): pick Cursor model variants from a submenu in live sessions
- 9554d79fccd1e038085849359e87dad348ae2f6d docs: describe changes in the 0.37.3.4 maintenance release
- 1b5740bc946024e0f3dec16753e0e7044c509fea Carry upstream PR #2841: fix(web): count only the group members the list shows
- ebab5fd49efa00b62439bf3786aa7d9e31f2972c docs: describe changes in the 0.37.3.3 maintenance release
- 72c2ffa4f3764542f55186840dcde74165460fdb Carry upstream PR #2780: perf(web): subscribe to session quick-action mutations once per list
- f9903a0a3ae6432b330ecb13da61ff5e546106bc Carry upstream PR #2781: fix(cli): forward the runner's childStarted:false on spawn errors
- 178dd33b2927b83ff623ef494226376242723450 Carry upstream PR #2784: fix(cli): never send session-alive after session-end
- 763d7b86a1488ce16ee18be19f82e359e7e4e6f8 Carry upstream PR #2790: fix(web): size the Mark as read icon like the other session menu icons
- b1a5e4463d7f3dbbcfcb95e1acb1170f953b95be docs: describe changes in the 0.37.3.2 maintenance release
- 6e0fd1b5107234bb612daf8d96829df7ded4edb5 docs: describe changes in the 0.37.3.1 maintenance release
- 6269e97da989207379bc6f93437d80a78560d7bf fix(web): keep the per-directory new-session button visible
- 1279efbd83dbbbc20a9aa7b3ee92f7c30de69363 fix(ios): keep diff review drafts edited while their send is in flight
- 474ca1d82c7bf0ff774c01f0e46b3adf438b02e9 docs: disclose fork-only fixes in the 0.37.2.1 release notes
- e0cbde709e613b732ffcdc1fdee0e6dc3819be13 fix(ios): resize retained shell when switching back from agent mode
- b8e510279ed6d899d6f1c0aa25f4e67f2b3f9529 fix(ios): serialize message window snapshot persistence across actor reentrancy
- 38cdd3bf750f78f01f2d38953432ea55a01d558e fix(ios): keep diff review drafts until delivery succeeds
- a672c4da71f809c52eb92e57021e13fd95c9a17d docs: describe changes in the 0.37.2.1 maintenance release
- 3705481a8c90eb2778a00673419c61066941567b chore: retain maintained release tooling and audit history
- 9d1cd9fd8a6c1b584ad57d94b06d0a8e17489ebb fix(hub): reconcile maintained v38 databases with fcm_devices.preferences_json and run_id backfill
- ecfcd37bb1a2ef50b42659382b840cc3fa0a131c Carry upstream PR #2342: perf(hub): index uninvoked local message lookup
- 0150295b5c630bc949182ae9127b6370db6334a8 fix(hub): admit follow-up sends in order while resolving the default
- 05ad76cd152ff06358ecc03bf4b766fee791755f Preserve rejected permission response details through Cloudflare
- 20fa89c2c0ee9caf8a8aa89718a68a560ee5a19d Fix Codex patch preview interactions and summaries
- c960f3ab65f0ce413740873955a9e20195113b54 test(cli): wait for the Agy cancellation backoff to begin
- 2c15ba909f9846582eaef48db361e74b1a039226 test(cli): preserve macOS path and Linux parser fixture isolation
- 1e3355e42b0ca415293d8e3f5641c75f73a38e3d fix(android): keep grapheme Matcher state valid
- 95b0caeb47087f344817c4362c18dab4e07dc74d fix(android): retain Codex plan spinner and retry CAS
- 903c5960cc5e83f4e5dbec923dbc2f340190840e chore(release): keep maintained release workflows and Bun 1.4.4
- f28160096c88130cb83bb78e9e44762b163933f4 Keep skill discovery roots and test HOME isolation
- 89bcce14a5f96810a8593108c1ca4498d296cf2e test: align cross-PR test mocks and labels
- b8f5ead45fd38b36fef5729e55ec9fff21ec7b99 Carry upstream PR #2631: feat(cursor): display reported Cursor account quotas and billing-cycle reset
- 3cd7bf0905a78d52870abbb52f0b5dcbfe806108 Carry upstream PR #2649: feat(cursor): fork and rewind Cursor ACP chats from native store copies
- 739624961a4c45f50a990eb90016009f017fe3c4 Carry upstream PR #2737: feat(shared): optional peer-tool fields on citation steer helper
- 6251a13c69adfb71b803a92f1f122ac614349739 Carry upstream PR #2735: feat(hub): work-graph open-loops query over work_ad status
- f48ea228ea457670ed386683981975146b80bc20 Carry upstream PR #2459: fix(cli): send ready only when no input is pending
- ce2599524f44c5d442b0efafd261dc8ea4a40fda Carry upstream PR #1729: fix(web): Enter inserts newline when composer is expanded
- 0e073a5da8a96cf5f2d9251f88c4049b52db858f Carry upstream PR #1711: feat(web): make detail headers horizontally scrollable
- 6b89689349bc598306a1af81b25b40efb6de12cc Carry upstream PR #1702: fix(web): debounce and cancel stale file searches
- 35e743685a5a4b1c8aed6b967982a55b9f474bce Carry upstream PR #1695: feat(web): add fullscreen preview for shared turns
- 33a0d9e2275216a57d2f2ffecdf7f0b09cea5620 Carry upstream PR #1158: fix(web): unify session header display labels

## Open upstream pull requests

- #2876 [CLEAN] fix(web): set a default model per agent in Settings @ b2842bb841707dfe81647bd006598217a65afeb8 (https://github.com/tiann/hapi/pull/2876)
- #2875 [UNKNOWN] refactor(cli): share queued Steer reservation checks @ 1a36d5f4fe76ee06fa75a348932ee79d4a54a9d6 (https://github.com/tiann/hapi/pull/2875)
- #2874 [UNKNOWN] refactor(cli): share ACP MCP server conversion @ a5c324cc47d9888a14c61975397f9f949b478e77 (https://github.com/tiann/hapi/pull/2874)
- #2873 [UNKNOWN] refactor(cli): share the ACP shutdown settlement timer @ b17da9e096d3e76360a9772ae4145345bf8fa153 (https://github.com/tiann/hapi/pull/2873)
- #2872 [UNKNOWN] fix(agy): render ACP edit, read, and background task cards @ c815de43291dd7304b43fd32126407df3b92c0e3 (https://github.com/tiann/hapi/pull/2872)
- #2870 [UNKNOWN] refactor(cli): remove legacy stream-json transport for agy @ ba2b3a0e1882d8ca04c13b71da7697c2fab2a4f3 (https://github.com/tiann/hapi/pull/2870)
- #2869 [CLEAN] feat(grok): show one Grok Build choice when unified Grok replaced Cursor @ 73910ca6e79d96bed00ac72fe314e3c7e9d39402 (https://github.com/tiann/hapi/pull/2869)
- #2868 [UNKNOWN] fix(agy): report the model agy acp runs when none was requested @ ec43c830f7e043dfa18aba12ca7ce5dee6667b67 (https://github.com/tiann/hapi/pull/2868)
- #2864 [UNSTABLE] feat(zcode): add ZCode agent flavor @ c2ae8e2095e07cc08f4ee98e3f67f248b836d790 (https://github.com/tiann/hapi/pull/2864)
- #2863 [CLEAN] fix(web): clarify session archive and reopen feedback @ 9c6945d888e244a4adfea1ab86ef3c3235443aa9 (https://github.com/tiann/hapi/pull/2863)
- #2860 [UNKNOWN] docs(cli): clarify when callers should request terminal wake @ 6c5921ead9750a87b8fe41c54c3cef8d02c508c6 (https://github.com/tiann/hapi/pull/2860)
- #2859 [UNKNOWN] feat(cli): support HAPI_READ_ROOTS for extra read-only roots @ 283878c1a677e3d36aad07e4720aed080379e7a2 (https://github.com/tiann/hapi/pull/2859)
- #2858 [UNKNOWN] feat(agy): expose HAPI peer tools on Antigravity ACP sessions @ 50c700a16166e992df9059f03fc0317d9ee0f99d (https://github.com/tiann/hapi/pull/2858)
- #2856 [UNKNOWN] fix(web): avoid autolinking bare filenames @ fd64085997cd6a1e4786a0d5aeaf427445e7e5ba (https://github.com/tiann/hapi/pull/2856)
- #2855 [UNKNOWN] fix(web): respect manual pinned section collapse @ 5d96bd311b59fb86e24029ee6b53b5a60d3bcc47 (https://github.com/tiann/hapi/pull/2855)
- #2854 [CLEAN] feat(cli,shared): preserve Claude user uuid/parentUuid in projection meta @ 93543527d8d606e3a956aa945dea575d91ad2494 (https://github.com/tiann/hapi/pull/2854)
- #2850 [CLEAN] feat(cli): hub-backed Claude cold resume from rotated transcripts @ db819c12683670d298be547d9ff01366276bd68a (https://github.com/tiann/hapi/pull/2850)
- #2849 [UNKNOWN] feat(agy): gate sensitive HAPI MCP tools at the bridge and expose peer/media/PR tools @ 52d8e0dcd451a4122d65d477f382e72c64040e34 (https://github.com/tiann/hapi/pull/2849)
- #2848 [UNKNOWN] Add verified native DSH conversation forks from history @ 9444d5a88bed9935550c0b809134cda5df5f1ca4 (https://github.com/tiann/hapi/pull/2848)
- #2843 [CLEAN] fix(web): include attached PR in session list search @ e03078f1cd61d3f5e776f4783d2d4d92af5c6904 (https://github.com/tiann/hapi/pull/2843)
- #2841 [UNKNOWN] fix(web): count only the group members the list shows @ ee31fbac60230e7235f34c7a4b7fd449658615f9 (https://github.com/tiann/hapi/pull/2841)
- #2839 [CLEAN] fix(hub): strip forged archived lifecycle on REST create/adopt @ babd9cf605a96394db30b0d92b954bece33580ed (https://github.com/tiann/hapi/pull/2839)
- #2828 [UNKNOWN] fix(cli): tolerate filler fields on session_job list @ c660aa8bf312ca1757d589d4b501a8c97481c7c7 (https://github.com/tiann/hapi/pull/2828)
- #2819 [UNKNOWN] fix(web): show the per-directory new-session button on touch devices @ a031c75b02a9bdf75497ae60aba64a46bfafb0c0 (https://github.com/tiann/hapi/pull/2819)
- #2817 [UNKNOWN] feat(hermes): integrate Hermes Agent through ACP @ 7c1613360ff00c53b41e6ef45653e603030cbe03 (https://github.com/tiann/hapi/pull/2817)
- #2816 [UNKNOWN] fix(ios): resize retained shell when switching back from agent mode @ d20dbb91e18a383fa73bd9386c178faab7d29f90 (https://github.com/tiann/hapi/pull/2816)
- #2815 [UNKNOWN] fix(ios): keep diff review drafts until delivery succeeds @ 43b3bf1d2bc23a7bbdb5bc39718803df1aca9784 (https://github.com/tiann/hapi/pull/2815)
- #2810 [UNKNOWN] perf(web): optimize streaming markdown rendering, file viewer, and realtime voice resilience @ 2cd8778415f5b2c6945cfc6af197874f76348b11 (https://github.com/tiann/hapi/pull/2810)
- #2809 [UNKNOWN] fix(cli): harden logger rotation, Claude SDK stderr/control/backpressure, and ACP tool-call tracking @ 674bc286739f2caa88c4348497bfad2624e0c1f5 (https://github.com/tiann/hapi/pull/2809)
- #2808 [draft] fix(cli): let DSH wait for a human answer without a timeout @ 8e242d553d5d9025555a0e146f079163a8ceecde (https://github.com/tiann/hapi/pull/2808)
- #2806 [CLEAN] perf(hub): stop resending answered requests' tool inputs on every state update @ 55d6221144b54e4568fa5739cf3f0cb3f834b0aa (https://github.com/tiann/hapi/pull/2806)
- #2805 [UNKNOWN] feat(web): optimize PWA, SSE, GET timeouts, media loading, uploads, and terminals for weak and slow networks @ e1489cd4ca2d9178c00efa6408b4a57b8a0f3c09 (https://github.com/tiann/hapi/pull/2805)
- #2804 [UNKNOWN] fix(cli,hub): unify multi-entry failover, harden RPC watchdog, control plane, and terminal reconnects @ 60c354da21156d807d023d0bfd60b9380e911b07 (https://github.com/tiann/hapi/pull/2804)
- #2803 [draft] feat(cli): dsh — keep the session live across dsh runtime and plugin updates @ b25eca24afb0a888ec52f7ace0475771adff5d90 (https://github.com/tiann/hapi/pull/2803)
- #2801 [UNKNOWN] perf(hub): improve HTTP, SSE, static asset, and SQLite efficiency on weak and slow networks @ 4bbbb225fda1d8464d73b9cb129c5a43f81d6dc1 (https://github.com/tiann/hapi/pull/2801)
- #2798 [UNKNOWN] feat(hub): add an agent-quota auto-refresh switch @ ca56ca02f79a176f9fc115feaa44d19b767401e3 (https://github.com/tiann/hapi/pull/2798)
- #2797 [UNKNOWN] feat(cli): dsh — send a turn again when it fails before any tool call on a transient error @ aead98ae9232d89cd154498c1ec7d2eb70646dd1 (https://github.com/tiann/hapi/pull/2797)
- #2796 [UNKNOWN] fix(cli): acp — keep framework log lines and a bare "Error:" off the transcript @ ca1a5fa1c489dc75bddb72e6f1c295453f880d6a (https://github.com/tiann/hapi/pull/2796)
- #2795 [DIRTY] refactor: declare native session id facts per flavor and read them through queries @ 292beb79ce3240d1377b35f51e11736b78b3268a (https://github.com/tiann/hapi/pull/2795)
- #2794 [UNKNOWN] feat(hub): support ServerChan Max and ServerChan 3 SendKey routing @ b01971396acf04ae9555318ee3538e6f6c6d9321 (https://github.com/tiann/hapi/pull/2794)
- #2793 [UNKNOWN] fix(cli): dsh — replace the agent before the next message when its profile changed @ 1ee40eebe4853eb3f12c124805027bc1ba0d63f0 (https://github.com/tiann/hapi/pull/2793)
- #2790 [CLEAN] fix(web): size the Mark as read icon like the other session menu icons @ a3586a14ca60a9be2c8942e2c7d7418e30db80d1 (https://github.com/tiann/hapi/pull/2790)
- #2789 [UNKNOWN] hapi-group-leader: say what a leader that stays keeps outside its context @ b5001b41741da61e484206da4a2a12e20e898545 (https://github.com/tiann/hapi/pull/2789)
- #2788 [UNKNOWN] feat(hub): notify a group leader when a member stays blocked on a request @ 5c514a722ba21811f888b44c1a9e0518edfd8368 (https://github.com/tiann/hapi/pull/2788)
- #2787 [UNKNOWN] feat(web): add a cross-project Needs you filter to the session list @ c7c862f2224dde3ee86579b323f99fd602292e83 (https://github.com/tiann/hapi/pull/2787)
- #2786 [UNKNOWN] feat(hub,cli): mark a leader's own group members in list_peers and add --group @ ad241807eae42ce5feb7aaa605096514f1c3814e (https://github.com/tiann/hapi/pull/2786)
- #2784 [CLEAN] fix(cli): never send session-alive after session-end @ 5426c6903ef94053dba85b0d8402c12489a522ee (https://github.com/tiann/hapi/pull/2784)
- #2782 [UNKNOWN] perf(web): stop re-rendering every transcript row on each live message update @ 0a8be04f448354db2f81ede24c0c38bd9a6c6da5 (https://github.com/tiann/hapi/pull/2782)
- #2781 [CLEAN] fix(cli): forward the runner's childStarted:false on spawn errors @ 6c8101df5e04aae6e770d9e9909a9f324a0a3fe4 (https://github.com/tiann/hapi/pull/2781)
- #2780 [CLEAN] perf(web): subscribe to session quick-action mutations once per list @ 50723c96287c8708caa7a1158d2527e3b20f3167 (https://github.com/tiann/hapi/pull/2780)
- #2779 [CLEAN] feat(build): pin the tunwg download and verify its sha256 @ 8af5653b3e75881de925ce2123d07c9dd0ded440 (https://github.com/tiann/hapi/pull/2779)
- #2778 [CLEAN] fix(grok): keep tool_error stderr diagnostics out of the chat @ 7aa2caf629dc80349e08d306500a98898d0b69ca (https://github.com/tiann/hapi/pull/2778)
- #2773 [UNKNOWN] hapi-group-leader: let the hub wait for members' replies @ 1a362cc618b81495a97100d07982af8e309d873f (https://github.com/tiann/hapi/pull/2773)
- #2771 [CLEAN] fix(grok): prefer unified Grok Build for new HAPI sessions @ 2bb2fbe74603fac2169bae1d9d1a008d884f0396 (https://github.com/tiann/hapi/pull/2771)
- #2768 [UNKNOWN] feat(cli): list_peers marks what holds a session up, and inspect_peer lists the requests it waits on @ cfab68abdeeb86e20aefc7dfbe6bc4860bb07d3e (https://github.com/tiann/hapi/pull/2768)
- #2760 [UNKNOWN] fix(web): tell a failed conversation load from an empty one, cut pages that never come or were superseded @ 706ff0cb7e7e8a8b621392b55b64079e54331da4 (https://github.com/tiann/hapi/pull/2760)
- #2759 [UNKNOWN] fix(web): make REST writes and SSE recovery hold up on a weak line @ b77970e17b48a8e43bb4321088e90c087e04f34a (https://github.com/tiann/hapi/pull/2759)
- #2758 [UNKNOWN] fix(hub,cli): harden queued-message delivery, cancel probes, and CLI reconnects on weak networks @ 7ae04d88400bd5dbc60e348f6310b841bc4418eb (https://github.com/tiann/hapi/pull/2758)
- #2755 [draft] feat: bots keep the peer session tools while they are off for everyone else @ 90ea8c810428a544e7dd9ea3f9c3afce106b7233 (https://github.com/tiann/hapi/pull/2755)
- #2754 [UNKNOWN] feat: hub-wide setting to disable peer session tools @ 96c92fdb27f8fcc8d9c87816f68deb42a5a5fac7 (https://github.com/tiann/hapi/pull/2754)
- #2753 [draft] feat: a bot keeps its schedules across a pause; hapi task (part 6 of #2746, on #2614) @ 8d0c3ff44761b8fb592cc8fb5cd80360e6b6fe28 (https://github.com/tiann/hapi/pull/2753)
- #2751 [draft] feat(web): the bots section, the New bot dialog, and the ledger (part 5 of #2746) @ a5161641634c862b40a0882624408a0dafe0be09 (https://github.com/tiann/hapi/pull/2751)
- #2750 [draft] feat(cli): bot home chat, hapi item, hapi peer-answer, and prepare-bot-home (part 4 of #2746) @ 4fd6ab7e84fded7ccc2897e1c08449353c79e46f (https://github.com/tiann/hapi/pull/2750)
- #2749 [draft] feat(hub): bot service, ledger routes, needs-you, and delivery (part 3 of #2746) @ 1ac53b0811edcdf1e8acda48fe42bff52d3a1034 (https://github.com/tiann/hapi/pull/2749)
- #2741 [CLEAN] feat(cli): Cursor-only display_links MCP for unmangled URLs (re-cut #1564) @ 39f808e42fba6c5467216b99893991843a4fca4b (https://github.com/tiann/hapi/pull/2741)
- #2740 [DIRTY] feat(cli+hub): archive_peer MCP/CLI with live-work guard (#2020) @ f86da33b84468d3b1e509ca049af4010fabb9cc5 (https://github.com/tiann/hapi/pull/2740)
- #2739 [CLEAN] feat(cli,hub): search_peers beyond list_peers recency (re-cut #2010) @ 733872bdc4017049cbbca1216c6e40e66ff3ab1a (https://github.com/tiann/hapi/pull/2739)
- #2737 [CLEAN] feat(shared): optional peer-tool fields on citation steer helper @ d9ef5ba356d1a2f5f93ef6ce1a2e44de45a43393 (https://github.com/tiann/hapi/pull/2737)
- #2735 [CLEAN] feat(hub): work-graph open-loops query over work_ad status @ 6db0e1f5ea7ae895b562be1f7fd22a7f707960be (https://github.com/tiann/hapi/pull/2735)
- #2731 [UNKNOWN] feat(hub,web): end an SSE connection whose page stays hidden @ 9b0718b167687a8e1a796a75370f0bf9a6c75b60 (https://github.com/tiann/hapi/pull/2731)
- #2725 [UNKNOWN] feat(web): say of a message a stop left in the queue that it was not sent @ 243857828ccde1b0a21c37b17ed98689761ca46f (https://github.com/tiann/hapi/pull/2725)
- #2723 [UNKNOWN] feat(web): say at once that a session is being stopped, and follow it to its end @ 6b91353cdaafb7e5ecc7e2367a798d4d917875af (https://github.com/tiann/hapi/pull/2723)
- #2722 [UNKNOWN] feat(hub): force-stop for a session an abort did not stop @ afa25472dbbc1618b841b1eae2d5aa1e85b984df (https://github.com/tiann/hapi/pull/2722)
- #2721 [CLEAN] fix(agy): run always-proceed in agy's native auto mode @ bbfe98a7510e8762f156710656e730de3c560165 (https://github.com/tiann/hapi/pull/2721)
- #2718 [UNKNOWN] fix(cursor): show terminal turns when a Cursor chat resumes over ACP @ de6c42c3f50d608fe4727401d49ba2aa600530b7 (https://github.com/tiann/hapi/pull/2718)
- #2717 [UNKNOWN] fix(cursor): keep one chat across terminal and remote handoffs @ f4b2c928a092aa8f61b9d08f22c81bc17335f5f3 (https://github.com/tiann/hapi/pull/2717)
- #2716 [UNKNOWN] fix(import): page local transcripts so large sessions can be imported @ 844d24a785494954d496c39a742eb0a559763594 (https://github.com/tiann/hapi/pull/2716)
- #2714 [CLEAN] fix(cli): stop cleanupAndExit exit-retry loop, cap log file size @ c5121b16736536b18422158b51399b52f10cdb94 (https://github.com/tiann/hapi/pull/2714)
- #2705 [DIRTY] fix(opencode): continue the same conversation after the ACP child dies @ 2e0e82b02da4de9c0594caed12445f4f8cff4341 (https://github.com/tiann/hapi/pull/2705)
- #2695 [UNKNOWN] feat(web): a side panel for scheduled sends and for messages sent while the agent works @ b886b092e25d7ecf2666ad1029dedf54990faa94 (https://github.com/tiann/hapi/pull/2695)
- #2684 [UNKNOWN] feat(web): choose Queue or Steer for one message from the Send button @ 4891489cc3b7d418236ffc7f9b880e9400be73a2 (https://github.com/tiann/hapi/pull/2684)
- #2678 [UNKNOWN] A cancel outlives the page, and the hub remembers it for a request of that message still on its way @ 68c38adf46347400175ab3e8af5eaddcfe9c22df (https://github.com/tiann/hapi/pull/2678)
- #2667 [UNKNOWN] feat(web): keep a message sent while the agent is working out of the thread @ 63856931893e5e06ff940ee73a5bd1cd5cc1c659 (https://github.com/tiann/hapi/pull/2667)
- #2666 [UNKNOWN] feat(web): show a sent message in the thread at once, with one on its way at a time @ a1583c6a2ccb30810182c51b8fcfb296fa392192 (https://github.com/tiann/hapi/pull/2666)
- #2661 [UNKNOWN] fix(web): preserve backslashes before dots in Windows paths in user messages @ ec519fe51731e5efebfb1566e123d7d21a1fc22d (https://github.com/tiann/hapi/pull/2661)
- #2659 [DIRTY] hub: generation-keyed durable live-work (#2658) @ 007a26829d6513259ede73868e3503533e843bac (https://github.com/tiann/hapi/pull/2659)
- #2654 [UNKNOWN] feat(ios): support Cloudflare Access–protected hubs @ 349fbc73ed41ec5847005d6f718ec2e8a23af181 (https://github.com/tiann/hapi/pull/2654)
- #2649 [UNKNOWN] feat(cursor): fork and rewind Cursor ACP chats from native store copies @ 73fde13484287048d452471b5e8155e40ed4d91d (https://github.com/tiann/hapi/pull/2649)
- #2647 [UNKNOWN] iOS: pick Cursor model variants from a submenu in live sessions @ 01bd509c1ff135629ca85c24c31483e54d1d1d40 (https://github.com/tiann/hapi/pull/2647)
- #2645 [UNKNOWN] feat(web): offer text attachments for long pastes @ 4a675cfbffdcaebc96a87f0a3828d8cb183d7428 (https://github.com/tiann/hapi/pull/2645)
- #2644 [UNKNOWN] Resume cross-host legacy Cursor sessions as ACP via the owning runner @ 5578206e8d08273d8d528937885a26181f434afb (https://github.com/tiann/hapi/pull/2644)
- #2631 [UNKNOWN] feat(cursor): display reported Cursor account quotas and billing-cycle reset @ 3aa980a73bd762f4e4cebed18e9803f87fb3555f (https://github.com/tiann/hapi/pull/2631)
- #2629 [UNKNOWN] feat: allow portable conversation branches to and from Cursor @ f62f5822b3d5b7cca16aae87caabad609634abfb (https://github.com/tiann/hapi/pull/2629)
- #2628 [UNKNOWN] fix(cursor): confirm native permission changes before applying them @ 66ca512b1a7da408d076c8a44941e5cd358860e3 (https://github.com/tiann/hapi/pull/2628)
- #2618 [UNKNOWN] feat(dsh): import existing DSH sessions from the runner's disk @ d6fb499fa9f371dcae42bd6d34e79b825078d7d3 (https://github.com/tiann/hapi/pull/2618)
- #2617 [UNKNOWN] feat(dsh): expose the reasoning-effort control for DSH sessions @ bcd51136fb094f96910ad8d91c75ab079aceb613 (https://github.com/tiann/hapi/pull/2617)
- #2615 [UNKNOWN] Offer repeat and queue tasks in the clock panel, with a task bar @ d379131e2d22fa77169da517a5e7f0a7d22e1156 (https://github.com/tiann/hapi/pull/2615)
- #2614 [UNKNOWN] Add session tasks: repeat and queue prompts the hub sends unattended @ afd174d7dc873df6d1c0523d01b6056dede105a8 (https://github.com/tiann/hapi/pull/2614)
- #2613 [UNKNOWN] Resume an inactive session when its scheduled message comes due @ 81f07a6adc44f40ae310301e745cd9041bf96e00 (https://github.com/tiann/hapi/pull/2613)
- #2612 [UNKNOWN] fix(cli): reopen Claude sessions after runner recovery @ 312f8b93ed266ab788e0660b8deb1c3989e75aeb (https://github.com/tiann/hapi/pull/2612)
- #2609 [UNKNOWN] Allow clearing a custom session name back to auto naming @ bb37fd8fd82f813a18900323b54e660e736c0ff3 (https://github.com/tiann/hapi/pull/2609)
- #2608 [UNKNOWN] feat: upload, delete and insert session files from the files panel @ d63f19c9ff9019a81770fd284771b466070a6be1 (https://github.com/tiann/hapi/pull/2608)
- #2601 [CLEAN] feat(web): persist composer text drafts in localStorage @ 658e72cec6e9cc93a36d6c7fc4768635e4852d85 (https://github.com/tiann/hapi/pull/2601)
- #2600 [UNKNOWN] fix(ios): refresh chat appearance after system theme changes @ 993a208290f0331f15d60894de99c8c339c6356f (https://github.com/tiann/hapi/pull/2600)
- #2599 [UNKNOWN] feat(hub): add QQ bot direct-message notifications @ 52694e5344dc7a2d0832ad7f8e9469df0bf5ad7a (https://github.com/tiann/hapi/pull/2599)
- #2598 [UNKNOWN] fix(web): stop autolinks at CJK punctuation and wrapping emphasis @ 0c8c4e7db12ea970960a19e875af98c7bfb0e0ae (https://github.com/tiann/hapi/pull/2598)
- #2595 [DIRTY] fix(agy): place a lone unechoed Antigravity steer before its reply @ 63aff1368d43f60d6f8dc1e6049e6c4fc14c68d0 (https://github.com/tiann/hapi/pull/2595)
- #2590 [CLEAN] fix(cli): publish Kimi resume ids only after the native session confirms them @ cae64267ea569559e13b7c9339d4732b8c2fc807 (https://github.com/tiann/hapi/pull/2590)
- #2587 [UNKNOWN] feat(web): add optional mobile machine filter button @ 45fa1f2bf8240db12bb283989e8d387e27c64934 (https://github.com/tiann/hapi/pull/2587)
- #2569 [UNKNOWN] fix(pi): start and stop Pi correctly on native Windows @ f5fffb30d3fcd2a5dd5bd492cfa694985bb41b5f (https://github.com/tiann/hapi/pull/2569)
- #2563 [UNKNOWN] feat(agy): add local session import across shared, cli, hub, and web @ b2e39cc8d93126790f55baa7df88bead2a6498e7 (https://github.com/tiann/hapi/pull/2563)
- #2561 [UNKNOWN] fix(agy): settle background tasks across reattach, turn end, timeout, kill, and abort @ 4169de166f0d9a0657ed082851dcf22db9da7a2c (https://github.com/tiann/hapi/pull/2561)
- #2550 [UNKNOWN] perf(web): route-level code splitting — cold-start eager JS -70% @ 620456fd0d464d49df7d7c9205bb3df9f178ed61 (https://github.com/tiann/hapi/pull/2550)
- #2549 [UNKNOWN] perf(web): seed the session detail from the list row for a 0-RTT first open @ 9b144a8c8b4bf523fb011a9bc92f1b01c297cc68 (https://github.com/tiann/hapi/pull/2549)
- #2547 [UNKNOWN] feat(hub,web,shared): opt-in developer-mode telemetry (interaction, diagnostics, performance) @ 1d7f25df33c9a559613d5b39daf40f6e6cd6977b (https://github.com/tiann/hapi/pull/2547)
- #2530 [CLEAN] feat(web): fold blocked lens into combined session list filters @ 5a8fc34102eb30ce27e19670ddf6e8b80fea72f0 (https://github.com/tiann/hapi/pull/2530)
- #2525 [UNKNOWN] feat(cli): hapi peer-tool — run peer MCP tools from the command line @ 88a554259ec53c5435445f1ee77777e7a75918de (https://github.com/tiann/hapi/pull/2525)
- #2516 [DIRTY] perf(hub,shared,web): update session schedules without refetching the list @ ae8646878071b1bd911797a1f10759626fa22d7c (https://github.com/tiann/hapi/pull/2516)
- #2512 [UNKNOWN] feat(session): hibernate idle runner sessions and resume on demand @ 08a00516d7322d56b6fd4af948bbf939576414ae (https://github.com/tiann/hapi/pull/2512)
- #2511 [UNKNOWN] fix(codex): coalesce history replay metadata writes @ 2e348132fe8c5826e6b36d005db20e341f804681 (https://github.com/tiann/hapi/pull/2511)
- #2507 [UNKNOWN] feat(codex): support catalog-gated Ultrafast service tier @ 5c88f005ccafe8e42319c75620f75e289c2f484e (https://github.com/tiann/hapi/pull/2507)
- #2503 [UNKNOWN] feat(web,hub): auto-clean outdated static caches on version change @ d55e105f2c6a21c6d9305bda8109cca89dfcf3bd (https://github.com/tiann/hapi/pull/2503)
- #2500 [DIRTY] fix(cli,web): acknowledge Codex question answers immediately @ f3247ddd8f249783010ce6539536e8bc35b870f4 (https://github.com/tiann/hapi/pull/2500)
- #2499 [UNSTABLE] fix(opencode): track questions by ACP request lifetime @ 2bcbf05b03d8564a5e84fcfb31c1ba9c11349d1f (https://github.com/tiann/hapi/pull/2499)
- #2495 [UNKNOWN] feat(cli): a claude stop parks the queue instead of auto-sending it @ 78367ac7db8d848fdbbdf76e0df54f610690d525 (https://github.com/tiann/hapi/pull/2495)
- #2494 [UNKNOWN] fix(web): make session re-entry non-destructive (keep the loaded window, never paint tool-only blanks) @ 851f3a05aafb226ad685a155a4ffc26626bed3bb (https://github.com/tiann/hapi/pull/2494)
- #2476 [UNKNOWN] perf(web): shrink cold bundle, SW precache, and defer voice/terminal chunks @ 1af0c9d0822fed3a547409cbcd69436bde43aa95 (https://github.com/tiann/hapi/pull/2476)
- #2475 [UNKNOWN] feat(hub,web): add a send-now affordance for abort-stranded queued messages @ 5fe1b3e55e595772281f9edc63f26da76f4b9ff2 (https://github.com/tiann/hapi/pull/2475)
- #2469 [UNKNOWN] fix(hub): settle tool-call rows when their result arrives + memoize tool-call upsert lookback @ caffb21222770d9c29f766a49dba913540792175 (https://github.com/tiann/hapi/pull/2469)
- #2467 [UNKNOWN] perf(web): streaming tail-append fast path + memoized message rows @ e5f5ac96d0d45173f355ae4d6c16844917ba866f (https://github.com/tiann/hapi/pull/2467)
- #2466 [UNKNOWN] feat(cli,web): real-time Claude sessions — partial-message streaming + goal frame forwarding @ 6cc4b1581ceb08117fe7920d084fe08a534b9e92 (https://github.com/tiann/hapi/pull/2466)
- #2465 [UNKNOWN] fix(web): survive SSE drops — heartbeat 60s, backoff reset on slow handshake, visibility refetch, message failover + session tail fallback @ 13675a1ec7e99590ed1350c0dfd2e429745c6af1 (https://github.com/tiann/hapi/pull/2465)
- #2463 [UNKNOWN] fix(hub): partition SSE replay ring buffer with a byte budget for message events @ 4d2cd46da9a4c91ec4caf22b01be7eaa6cf608c2 (https://github.com/tiann/hapi/pull/2463)
- #2462 [UNKNOWN] fix(web): a one-second dwell marks an open session read @ b3879e482f3557009f3d9ffc3abf8530d5749654 (https://github.com/tiann/hapi/pull/2462)
- #2461 [UNKNOWN] fix(web): end the residual fling when a user-intent older page lands @ e0f55c2d3060ac7c3cd417d0fc54c62528691691 (https://github.com/tiann/hapi/pull/2461)
- #2459 [CLEAN] fix(cli): send ready only when no input is pending @ 0ee9dae29af6136d824dbe095f1e747503676f35 (https://github.com/tiann/hapi/pull/2459)
- #2458 [UNKNOWN] feat(web,hub): link parent-child sessions and inspect live subagents @ 941175c32132d3b9961add33e2db63997100d45a (https://github.com/tiann/hapi/pull/2458)
- #2450 [UNKNOWN] feat(web): compact session rows + presence badge toggles as list view preferences @ e06cccfc0bd15834c96dab623229ee9b143af758 (https://github.com/tiann/hapi/pull/2450)
- #2444 [UNKNOWN] fix: unwrap local file:/// links in markdown and add bounded disk snapshot cache for generated media @ 41bc101be3193e3606f179f503c260ce84205cd4 (https://github.com/tiann/hapi/pull/2444)
- #2413 [UNKNOWN] fix(web): auto-load chat history when switching sessions in concise view @ a429e5011abcec7257d54aadb375c22815a7ea41 (https://github.com/tiann/hapi/pull/2413)
- #2411 [UNKNOWN] feat(web,cli): improve Markdown image failure states and retry loading @ 0bb81b388b47ce1543b1df9aa774cf258494ce46 (https://github.com/tiann/hapi/pull/2411)
- #2385 [UNKNOWN] fix(acp): correlate request_permission with drained tool calls, handle config_option_update, extract tool-result images @ af21957e8c8fb7b708087e1caec5099ab7efd90c (https://github.com/tiann/hapi/pull/2385)
- #2384 [UNKNOWN] feat(cli): ask_user_question over the hapi MCP bridge — interactive cards on every client @ af6eab1888a3d053f62d9fe78050f4e1abb55d07 (https://github.com/tiann/hapi/pull/2384)
- #2382 [UNKNOWN] feat(cli): demote agent session scheduling so load storms cannot starve the runner @ caa6d56242bd524fb63a49c63c3b4aefd206b7be (https://github.com/tiann/hapi/pull/2382)
- #2381 [UNKNOWN] feat(runner): external liveness watchdog heals frozen event loops @ 166fad2cdc779f57ed659919372acf02bd0462de (https://github.com/tiann/hapi/pull/2381)
- #2342 [UNKNOWN] perf(hub): index uninvoked local message lookup @ 23432b3ea8a39d21ad3f86fffeaa003b7aa8050b (https://github.com/tiann/hapi/pull/2342)
- #2329 [UNKNOWN] feat(cli): add Berry Agent flavor over ACP @ d606c7bac741f2a0dd053db5cffacd622ea6028e (https://github.com/tiann/hapi/pull/2329)
- #2320 [UNKNOWN] feat(cli): add Hermes agent flavor over ACP @ e0085d041c85fa44405695134eab080f64ae4fa6 (https://github.com/tiann/hapi/pull/2320)
- #2317 [UNKNOWN] feat(hub): per-turn title fallback for flavors without native rename tools @ 42ad831e0bf1dc631ad2b31d6afaab0cc9021245 (https://github.com/tiann/hapi/pull/2317)
- #2316 [UNKNOWN] fix(hub): page title conversation collection past tool-noise windows @ fe4263d511c0564687a26278e04d4065b3e536bc (https://github.com/tiann/hapi/pull/2316)
- #2302 [UNKNOWN] feat(hub): watchdog that force-reconnects runners wedged at the app layer @ e1aef307a40ee4266b5683ee9edc9c9446c1666a (https://github.com/tiann/hapi/pull/2302)
- #2251 [DIRTY] feat(peer): attribute handoffs and resolve durable agentSessionId @ e780831f43152df3091bf36c774ff6e15d7b9383 (https://github.com/tiann/hapi/pull/2251)
- #2236 [draft] feat(pi): share native terminal sessions with HAPI @ a62a828c472bc85df15d3c433f4f401bbcdb1220 (https://github.com/tiann/hapi/pull/2236)
- #2182 [UNKNOWN] feat(android): streaming dictation with deepgram realtime transcription @ ee20bc9cfb7bfe584ad23427ccaf3cc15d3df302 (https://github.com/tiann/hapi/pull/2182)
- #2168 [UNKNOWN] feat(web): remember project group expansion across reloads @ d17463aa292d05a3c443915c01e30a8c78bb3234 (https://github.com/tiann/hapi/pull/2168)
- #2151 [UNKNOWN] feat(android): Pi session import (list + dialog + continue-now) @ f3c39e2a58a91a8a0c2295104c02727594507b91 (https://github.com/tiann/hapi/pull/2151)
- #2150 [UNKNOWN] feat(android): Codex duplicate-merge confirm + archive/restart @ fe57b0e78d4d427b2e3fa6ee5dfb5c620d71d594 (https://github.com/tiann/hapi/pull/2150)
- #2149 [UNKNOWN] feat(android): Codex session import (sync dialog + inline history) @ 873b4828e52972bcb453c375894d2ded44e57eb1 (https://github.com/tiann/hapi/pull/2149)
- #2147 [DIRTY] feat: Boards — track and create GitHub work without leaving HAPI @ 9e0e37749ea48a0f583c6f4d3a562e50078dea55 (https://github.com/tiann/hapi/pull/2147)
- #2117 [UNKNOWN] feat(web): add opt-in local search history @ 943833257d278f6c9bf957a910c9c696a5632116 (https://github.com/tiann/hapi/pull/2117)
- #2093 [UNKNOWN] feat(web): add project session sorting options @ 9e93fae2c957d54058cac4c90f5171bb6d0c82c9 (https://github.com/tiann/hapi/pull/2093)
- #2092 [UNKNOWN] fix(codex): restore Web Rewind for shared sessions @ 7b0ef7d92b8323fae6d7f60735f480d9f123dc8a (https://github.com/tiann/hapi/pull/2092)
- #2076 [UNKNOWN] fix(cli): stream Claude and Codex assistant text @ 1f87080bb392a6c1874389e62f6fc91c25faa4df (https://github.com/tiann/hapi/pull/2076)
- #2074 [UNKNOWN] feat(hub): notify external channels when sessions need attention @ 88710df03aa8cb29265fe217af8d243f6f07da1a (https://github.com/tiann/hapi/pull/2074)
- #2051 [UNKNOWN] fix(codex): allow explicit resolution of indeterminate delivery blocking forks @ bba09a20ce6fca604e9fd398a25aeaae53fc981b (https://github.com/tiann/hapi/pull/2051)
- #2048 [draft] Fix blank chats behind hidden history pages @ 44a4a35aca386222b6e7b6d578a253bcea9fb91c (https://github.com/tiann/hapi/pull/2048)
- #2047 [draft] Add agent self-archive and peer archive tools @ 7a04c6f6c3a29760a1790be2b48265f4f88f5297 (https://github.com/tiann/hapi/pull/2047)
- #2043 [UNKNOWN] feat(dsh): permission modes via the shared ACP permission bridge @ 03f91d337e9b5241c68887664e0dc714ea4968d4 (https://github.com/tiann/hapi/pull/2043)
- #2036 [UNKNOWN] fix(codex): stabilize cold restore and deduplicate history acknowledgements @ fb78d3a3ed15e761ccdfcdf15bb93303132efb73 (https://github.com/tiann/hapi/pull/2036)
- #2035 [UNKNOWN] fix(runner): prevent Windows process probes from blocking session lifecycle @ 3c5e62034f9e12feff9ce4ecaa9028b080bab15b (https://github.com/tiann/hapi/pull/2035)
- #2029 [UNKNOWN] ci(android): publish debug APK artifacts and allow manual builds @ da13057e29e746eacda6ede4212da5f720df7775 (https://github.com/tiann/hapi/pull/2029)
- #2018 [DIRTY] feat(web): scroll the selected session row into view on navigation @ 1156d2822374fad7bdb2b33eec5830b94d29d0b5 (https://github.com/tiann/hapi/pull/2018)
- #2005 [UNKNOWN] fix(hub): reap machine-spawn stubs that never booted @ 66f86f420ca91e976a029d3d2d4a57fd3f75e3bd (https://github.com/tiann/hapi/pull/2005)
- #2001 [DIRTY] feat(android): add Wear OS companion module (:wear) @ 9b7eb0f1432f1a8a26c470856c2340adea19c53b (https://github.com/tiann/hapi/pull/2001)
- #1997 [DIRTY] feat(cli): cap live sessions at a configurable default of 20 @ 894990aea1e1f8c63152d50bef03449c2fbe70d0 (https://github.com/tiann/hapi/pull/1997)
- #1994 [UNKNOWN] fix(codex): preserve explicit permissions during shared startup @ f05680a06b54722594ede61558658f0be68cbf92 (https://github.com/tiann/hapi/pull/1994)
- #1990 [DIRTY] feat(web): labeled dual-pole sliders for settings binary rows @ 9d2a9fa720e10bebf977ace14f0d60e81cb4d47a (https://github.com/tiann/hapi/pull/1990)
- #1988 [DIRTY] feat(auth): support optional Cloudflare Access web sign-in @ d0cdc2f68f9a534b2c2545a438c137c51529a3db (https://github.com/tiann/hapi/pull/1988)
- #1987 [UNKNOWN] docs: link to HAPI Chat for VS Code @ 7600dfee702b277d3bdd9b5614ce0560cf999524 (https://github.com/tiann/hapi/pull/1987)
- #1980 [UNKNOWN] fix(web): keep iPhone PWA session toolbar below blurred strip @ 997fcf4997387a97a9c938291ce89298ed677149 (https://github.com/tiann/hapi/pull/1980)
- #1976 [UNKNOWN] feat(hub,cli,web): opt-in per-turn session title updates @ bb7afd9e2ab04221226d5e466b9d1e65e832a10c (https://github.com/tiann/hapi/pull/1976)
- #1972 [UNKNOWN] fix(web): route hardcoded UI strings through i18n @ e35f2c3f536b346dfb7a215d6af2d69fc23d82ff (https://github.com/tiann/hapi/pull/1972)
- #1961 [UNKNOWN] feat(hub): localize Telegram and web-push notifications @ 702e0abed28dfba042e398f7800387ef6659db15 (https://github.com/tiann/hapi/pull/1961)
- #1955 [UNKNOWN] fix(web): allow retrying failed abort requests @ 58faa21e6420662ec8a306944b3aafd562992385 (https://github.com/tiann/hapi/pull/1955)
- #1953 [DIRTY] fix(cli): doctor fails closed on Cursor HAPI MCP invoke path @ 1055c70b4ce24f7de787df3150fdd9a4b2f76113 (https://github.com/tiann/hapi/pull/1953)
- #1946 [UNKNOWN] fix(hub): map engine RPC failures to typed statuses (resume/reopen/archive/paths/pi-models) @ 1d56f7c96bf3de71dd770cf9525f477fc63a324c (https://github.com/tiann/hapi/pull/1946)
- #1944 [UNKNOWN] fix(web): keepalive-idle indicators in the sidebar and retirement of lost subagent traces @ 530ce5982ba7eb50575ebb34f359d3ce6a7580e8 (https://github.com/tiann/hapi/pull/1944)
- #1942 [DIRTY] fix(hub): make keepalive-idle reconciliation robust against metadata churn, replays and retries @ 971b11c8070fc9caa1a2aca695a90898edb4f906 (https://github.com/tiann/hapi/pull/1942)
- #1934 [DIRTY] fix(cli,hub): refuse Claude resume id overwrite and probe transcripts @ 6ea0bd703b29953f6c2ab87fb22306f9097d0b2a (https://github.com/tiann/hapi/pull/1934)
- #1921 [UNKNOWN] fix(hub): typed errors for undeliverable permission answers and aborts @ 8ae040618997de85f55d165671d9cafd5f5ebae5 (https://github.com/tiann/hapi/pull/1921)
- #1892 [CLEAN] fix(spawn-peer): treat permissionMode default as omit so stock yolo wins @ ff9bef872b3bb2161346186cb8405bd8c189cd8b (https://github.com/tiann/hapi/pull/1892)
- #1890 [UNKNOWN] fix(cli): bound path-policy symlink resolution with a deadline @ 03ee6edffd17998fa9789c93f1364c8e08df584b (https://github.com/tiann/hapi/pull/1890)
- #1889 [UNKNOWN] fix(hub): treat message traffic as session liveness evidence @ c14373464eddbcfd653287291dcf481c8af005a9 (https://github.com/tiann/hapi/pull/1889)
- #1886 [UNKNOWN] perf(hub,cli): stop unbounded session-history loads @ e45c382577bce06866e3555244122e88837ba240 (https://github.com/tiann/hapi/pull/1886)
- #1885 [UNKNOWN] fix(hub): repair hub URLs/CORS origins and accept same-host handshakes @ d5b78a3e33fbb217cdad46366a5eee3217796863 (https://github.com/tiann/hapi/pull/1885)
- #1881 [UNKNOWN] Nudge runner to reconnect idle session sockets when messages arrive @ 2cabd57ec60ff3841aa32cb8e818397b35de78df (https://github.com/tiann/hapi/pull/1881)
- #1879 [UNKNOWN] feat(cli): honor standard proxy env vars for hub egress @ 04a7489036e6c837f680cc93288988a3cb139ddf (https://github.com/tiann/hapi/pull/1879)
- #1878 [UNKNOWN] hub: keep sessions online while the runner still sees a live agent process @ c1fc4164e01cedb1d556906cf2df22dcce253055 (https://github.com/tiann/hapi/pull/1878)
- #1871 [UNKNOWN] feat(web): group action menu with pin, rename, and copy path @ 90361a589d0b9e8ce4cea733bf336f6c99a848c1 (https://github.com/tiann/hapi/pull/1871)
- #1867 [DIRTY] fix(cli): stamp test hub with HAPI_TEST_MARKER for orphan reap @ 50cfa158ac51ff3ca64b63096b977a01cce8c48a (https://github.com/tiann/hapi/pull/1867)
- #1849 [UNKNOWN] fix(hub): generate fork titles with the configured title provider @ a5af99bc864417b518fb46d50b400f5bcdf4816b (https://github.com/tiann/hapi/pull/1849)
- #1793 [DIRTY] feat(web): absolute datetime tooltips on relative ages @ a2f8f3a8298ea4a82c08d721696027c9a6a0e415 (https://github.com/tiann/hapi/pull/1793)
- #1791 [UNKNOWN] feat(web): add bilingual release history to Settings > About @ 2a5640d49b8d0bc1caa29018e7f44e7ce82707fd (https://github.com/tiann/hapi/pull/1791)
- #1788 [UNKNOWN] feat(web): expose agent quota queries in settings and context display @ d7563e0f1a8747e5d279feada5ebb2025a019f38 (https://github.com/tiann/hapi/pull/1788)
- #1762 [draft] feat(web): in-session message content search @ 30b531a4f494b1df058f14e75e3d04e2318e471c (https://github.com/tiann/hapi/pull/1762)
- #1758 [UNKNOWN] feat(web): add pin-in-progress session layout modes @ e0d28ca185283e826dc872c3e526a6ce063ab2b1 (https://github.com/tiann/hapi/pull/1758)
- #1753 [CLEAN] fix(runner): reject a spawn model missing from the machine's catalog @ d5fa8963fa91b825a04af6532a9d870dbd466088 (https://github.com/tiann/hapi/pull/1753)
- #1738 [DIRTY] fix(hub): capture AGENT_NOTIFY_SUMMARY from peer user-role deliveries @ 5a695fbd1bd367fe15835f9f9742cc37fe9fc160 (https://github.com/tiann/hapi/pull/1738)
- #1729 [UNKNOWN] fix(web): Enter inserts newline when composer is expanded @ f04288cacaae35ee2c50b381bc4db5604eb03f80 (https://github.com/tiann/hapi/pull/1729)
- #1718 [DIRTY] fix(web,hub): friendly file preview when session CLI is offline @ 4bd39ff866aa40f4d0eae4bb69cffcfeb60f5063 (https://github.com/tiann/hapi/pull/1718)
- #1715 [UNKNOWN] fix(pi,agents): tool-result images + provider-qualified set-session-config + live model catalogs @ 8eea473175ea5b94f2d29fd19bffbfaeb93e9dbd (https://github.com/tiann/hapi/pull/1715)
- #1714 [UNKNOWN] feat(codex): select provider profiles for web sessions @ a227310e3e7438b5940089748367339d060536b1 (https://github.com/tiann/hapi/pull/1714)
- #1711 [UNKNOWN] feat(web): make detail headers horizontally scrollable @ 6fc0f99f2116231d3753703883cafd20687fe53c (https://github.com/tiann/hapi/pull/1711)
- #1704 [UNKNOWN] feat(web): add independent session header Agent icon toggle @ 6173098bb0046cffc6bb53dded1a4bab9697838e (https://github.com/tiann/hapi/pull/1704)
- #1702 [UNKNOWN] fix(web): debounce and cancel stale file searches @ 2305ea9c82c5c544e3ee3156cd13251724803e6b (https://github.com/tiann/hapi/pull/1702)
- #1695 [UNKNOWN] feat(web): add fullscreen preview for shared turns @ 1477c9ae3f06e75caf883cb7b0c76f6cdc893338 (https://github.com/tiann/hapi/pull/1695)
- #1693 [UNKNOWN] feat(web): add fullscreen table preview and export actions @ 4350940f48926652441da58471fe21a375af22d6 (https://github.com/tiann/hapi/pull/1693)
- #1692 [UNKNOWN] feat(agent): add provider-specific agent detail inventories @ 250703615e42d63b9dd56984dfe6b08b019bdbe1 (https://github.com/tiann/hapi/pull/1692)
- #1684 [UNKNOWN] feat(attachments): persist original attachments in Hub @ 78daf57952cb99ce9bf9174b624b881a36668e0d (https://github.com/tiann/hapi/pull/1684)
- #1683 [UNKNOWN] feat(hub): add generic webhook notification channel @ 08fa9726e8d0dce5a5a263987fb54cb2ce649d21 (https://github.com/tiann/hapi/pull/1683)
- #1660 [UNKNOWN] fix(web): support RMB symbol aliases for skill autocomplete @ 761becdc3ffe30b3e8267c24dd8874cac295fc3a (https://github.com/tiann/hapi/pull/1660)
- #1659 [UNKNOWN] feat(web): add frontend composer history for loaded session messages @ 55e090a9736a90f36d3fed0a2f7283d9bb808ec7 (https://github.com/tiann/hapi/pull/1659)
- #1657 [UNKNOWN] fix(web): improve deferred generated-file download controls @ 7021088a91f8bf2100f34e27c4ae2cf4e21b3bcf (https://github.com/tiann/hapi/pull/1657)
- #1640 [UNKNOWN] feat: add lightweight shared Agent Studios @ b86a3b6c16c90ab80636a99f07ae9ca58bc129a4 (https://github.com/tiann/hapi/pull/1640)
- #1637 [UNKNOWN] feat(web): add desktop session sidebar toggle @ c5ecedd963a9fadd97060f3dcc5c32ba6750783c (https://github.com/tiann/hapi/pull/1637)
- #1621 [UNKNOWN] fix(sessions): make title generation discoverable @ 39d07578744a930f6a1cb08aa1a94a3593b0a58d (https://github.com/tiann/hapi/pull/1621)
- #1620 [DIRTY] fix(web): coalesce symlink path spellings in session list groups @ 72bd413a1c90a67f55e568c5b1097c3f8c46a8bd (https://github.com/tiann/hapi/pull/1620)
- #1615 [UNKNOWN] feat(hub): add optional WxPusher completion notifications @ 1bfc81e569287b847a508053440199a1f5c17218 (https://github.com/tiann/hapi/pull/1615)
- #1614 [UNKNOWN] Make web terminals persistent and attachable @ 64770fb335544e95bbbc549c55e3d587b428d8d0 (https://github.com/tiann/hapi/pull/1614)
- #1613 [DIRTY] fix(cursor): isolate HAPI MCP overlay to project mcp.json @ 957a3d00a110de0ecfda509d1ca458acfe43b9ed (https://github.com/tiann/hapi/pull/1613)
- #1611 [UNKNOWN] fix(scratchlist): persist manual ordering and improve draft actions @ 4438644944bb96f73455fdc21c098e9a1db19850 (https://github.com/tiann/hapi/pull/1611)
- #1581 [DIRTY] fix(web): clear stale drafts after delayed queued sends @ bf601f9c494993287db218240fae349fa7c11d50 (https://github.com/tiann/hapi/pull/1581)
- #1567 [UNKNOWN] feat: add Reasonix ACP integration @ aa7fdf0f5bfbacf811cf745409ae7aacb9c84bc3 (https://github.com/tiann/hapi/pull/1567)
- #1528 [UNKNOWN] fix(hub): make session timeout and reconnect state durable and consistent @ 3517c527077d71033ec3782185ca4cf6d280d0f4 (https://github.com/tiann/hapi/pull/1528)
- #1527 [UNKNOWN] feat(cli): survive terminal hangup by switching the session to remote mode @ 597c28d6bcb5dd2fc8938197d60e5dea9d327821 (https://github.com/tiann/hapi/pull/1527)
- #1523 [UNKNOWN] fix(web): unify agent task status presentation @ 7ecfcf16137ab05cce095ab105c30ae47ae096e0 (https://github.com/tiann/hapi/pull/1523)
- #1517 [UNKNOWN] Fix Telegram Mini App polish and file tree state @ d9767f92f0beb3a245ed2329030126441676e8e0 (https://github.com/tiann/hapi/pull/1517)
- #1447 [UNKNOWN] feat(web): add separate option to pin active sessions @ 19daba6f54b3bc99d4645dd3be25cdc6d2be7b4b (https://github.com/tiann/hapi/pull/1447)
- #1418 [UNKNOWN] feat(web): drag sessions into composer mentions @ fdcf6a6daa0b6e9dd0bacc4357aace0eb5270f01 (https://github.com/tiann/hapi/pull/1418)
- #1360 [UNKNOWN] feat: add notification preferences and customizable web push copy @ b9c9975ae1afa1455385fdd69509c3f8c169c728 (https://github.com/tiann/hapi/pull/1360)
- #1309 [draft] feat(web): customize session list toolbar @ 01a98c4efd4ddcfb0b8278c936ddd346f7e30936 (https://github.com/tiann/hapi/pull/1309)
- #1257 [UNKNOWN] fix(web): budget subagent messages separately from top-level history @ 6957978424f74209dca9295699137179282e80ad (https://github.com/tiann/hapi/pull/1257)
- #1242 [UNKNOWN] feat(web): show status and platform on the machines settings page @ 2c7a46f98f49a23e638f5188a6960ddc937cade3 (https://github.com/tiann/hapi/pull/1242)
- #1212 [UNKNOWN] feat(web): quote selected text from a message into the composer @ 93d8678da8535c3a812e166f43961c1c4ff50f92 (https://github.com/tiann/hapi/pull/1212)
- #1193 [draft] feat(codex): support app-server profile configuration @ 999f1d1170d382cc4fd5e5fdf6e0a6ab4a0bf65f (https://github.com/tiann/hapi/pull/1193)
- #1188 [UNKNOWN] fix(cli): run SDK metadata extraction in a temp cwd @ 1f23f857e4173a25f969879ef139487ec1c9955e (https://github.com/tiann/hapi/pull/1188)
- #1158 [UNKNOWN] fix(web): unify session header display labels @ b00e39794e707d3bdbd6ab1029b5a6576b3cf985 (https://github.com/tiann/hapi/pull/1158)
- #1093 [UNKNOWN] feat(web): add assistant response navigation @ 497c260dd7fe2f5f84b32fa01fcbe4e4e6a1310c (https://github.com/tiann/hapi/pull/1093)
- #1092 [UNKNOWN] feat(workspace): add scoped file and Git controls @ 4427e6e08b2fed4429c793af2841f7f47fb70bac (https://github.com/tiann/hapi/pull/1092)
- #1091 [UNKNOWN] feat(providers): add managed agent API profiles @ 0cf0d70310e9c58c5a41509793260a003822a9b4 (https://github.com/tiann/hapi/pull/1091)
- #1054 [UNKNOWN] fix(web): local-mode permission UX + stop OpenCode 500 spam @ 9cbe9b1fa24edec152bb610e0b1049930c723432 (https://github.com/tiann/hapi/pull/1054)
- #553 [UNKNOWN] feat(hub): add WeCom bot push notification channel @ 6e3da463f4fb213afc6a95d3005232e647f39ec6 (https://github.com/tiann/hapi/pull/553)
- #394 [UNKNOWN] feat(claude): sync Claude Code session title to HAPI web UI @ fb5f201ec230e0b7abdc15dcf26483d67a56a1be (https://github.com/tiann/hapi/pull/394)

## Required decisions

Record every open PR as carry, defer, or drop with its reviewed SHA before rebuilding.
Normal carries require ready CI/merge state, clear maintainer signal, latest-head HAPI Bot no-findings, proportional or evidenced scope, and preserved or accepted behavior.
Personal PRs authored by swear01 are auto-carry; record and report every failed quality rule after integration.
Official upstream is authoritative; upstreamed PRs are accepted and are not replayed.

## v0.37.3.6 selection

New base: upstream `main` at `bea661caae6d85f302b5b90e88cb81a5f8c915fe` (merged `#2520`, blocked sessions in the session list; hub schema `39` to `42`). Previous `origin/main` was `b0db1b5d8e4271547e07bfa06a4553359c11ea1b` (`v0.37.3.5`).

### Carries (33)

- **Unchanged-head carries from `v0.37.3.5` (23)**: `#1158`, `#1695`, `#1702`, `#1711`, `#1729`, `#2342`, `#2459`, `#2628`, `#2629`, `#2631`, `#2649`, `#2735`, `#2737`, `#2780`, `#2781`, `#2784`, `#2790`, `#2841`, `#2854`, `#2855`, `#2856`, `#2858`, `#2868`. `#2628` keeps its `PERSONAL_PR_POLICY_EXCEPTION` (Minor-only Needs changes).
- **New personal carries, HAPI Bot exact-head All stages passed (Minor only)**: `#2645`, `#2815`, `#2816`, `#2872`, `#2873`, `#2874`, `#2875`, `#2876`. `#2815` and `#2816` replace the fork-only iOS overlays `849f67966`/`779e18b8c` and `a439e1b6b`. `#2816` reports `PERSONAL_PR_POLICY_EXCEPTION` for status: its upstream `ios-simulator` job timed out after 31 minutes; the fork CI runs it again on the release tree.
- **New carries from other authors, HAPI Bot exact-head All stages passed**: `#2843` (1 Minor, 2 files), `#2839` (no findings, 7 files; strips a forged archived lifecycle on REST create/adopt).
- `#2771` at `cd4bccf2d`, `#2869` at `73910ca6e` and their follow-up stay fork-only overlays. `#2771` passed HAPI Bot at `2bb2fbe74` after the previous selection, but the shipped `#2869` head builds on `cd4bccf2d`; the accepted `#2869` Majors from `v0.37.3.5` still apply. `#2647` stays an overlay at its `v0.37.3.4` head.

### Integration repairs

- `fix(hub): reconcile maintained v38 databases` against `#2520`: the reconcile step keeps slot 38, and upstream's new slots 39 to 41 follow it. The test now expects the upgrade to end at `SCHEMA_VERSION`.
- `#2841` against `#2520`: the leader's member count counts only members the filters show and that did not float into Blocked; both PRs' tests kept.
- Pinned section rows get `quickUnpinPending`/`quickArchivePending` (`#2780` list-level state) after the rebase onto `#2520`.

### Personal PRs deferred

- `#2644`, `#2721`, `#2870`, `#2869` as a PR: unchanged heads with exact-head or stale Major findings (see `v0.37.3.5`).
- `#2684`, `#1418`: operator decision, inherited. `#2819`: the fork overlay ships an always-visible variant.

### Other open PRs

Unchanged-head rows inherit their `v0.37.3.5` decision. Moved heads stay `defer`: `#2530`, `#2863` (review not on the latest head), `#2590`, `#2806`, `#2864` (exact-head Needs changes). `#2520` merged upstream and is no longer open.
