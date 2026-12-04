# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
_(none yet)_

## Never do
_(none yet)_

## Product decisions
- 2026-12-03 · Maker chose build: On / the analyzer's file control is a real native input a tool probe finds, the number field's edge passes 3:1 on both viewports, the example credit satisfies C — why: All six blockers are defects in the built pages, not in the plan: the analyzer's file input is not a findable native input (page code), the number field's border is 2.18:1 (page style), and the example credit lacks the link to the work's so (from run_2bf10167-42f-infra-qa)
- 2026-12-03 · Maker chose build: On / the analyzer tool surface (its [data-capability]) carries exactly one visible data-jtbd-action control: the start control beside what it starts (the file/d — why: The single blocker is a defect in the built page: the analyzer's tool surface on / renders two visible buttons with data-jtbd-action, so the platform's real-use run has an ambiguous start control. The tester confirms both tools work end to (from run_5f587e62-183-infra-qa)
- 2026-12-03 · Maker chose build: On / the analyzer reads real full-length songs correctly and the platform's tap-tempo real-use run ends with a readout in Chromium and WebKit. 1) TEMPO ENGINE ( — why: All three blockers are defects in the built pages: the tempo detector misreads real songs (algorithm in the page code, the PRD promises the true BPM with candidates), and the tap-tempo real-use run reads the first [data-tool-output] on the (from run_125765d9-9af-infra-qa)
- 2026-12-02 · Maker chose build: On / the launch loop works for a first-time visitor at 1440x900: (1) Tap Tempo shows the rolling-average BPM and tap count from the first few taps at ANY interv — why: QA run run_7181dcbb-d25-infra-qa blocked on five findings, all page-code defects on /: tap tempo hides its result for slow taps (also the cause of both real-use timeouts), the analyzer ships no marked example, and the after-run loop overflo (from run_7181dcbb-d25-infra-qa)
- 2026-12-02 · Tap Tempo must display the rolling-average BPM and tap count from the first taps at any interval, including slow (≥2 s) taps; an implausible tempo may show with an honest warning but the pad must never sit silent on "Kee — why: QA run_7181dcbb-d25-infra-qa: 5 clicks at 3–16 s spacing produced no output ever, while ~440 ms clicks rendered "137 BPM · 4 taps"; the platform's own slow-tap scenario timed out at 270 s/263 s. A visitor tapping a slow song gets no number without this rule. (from run_7181dcbb-d25-infra-qa)

## Open issues
- 2026-12-02 · asset_plan 的 open-collection 照片槽在 build 阶段由图库搜索落地；本 run Pexels 可用而 Openverse 限流（HTTP 429），fallback 链兜底，勿把「图片未到」当丢图回退文案。 — why: 图片绘制通道（image drawing）本工作区不可用，所有照片只能来自图库搜索或站主上传。 (from run_a1b41c04-599-design)

## Lessons
- 2026-12-04 · Never put Google Fonts links in lib/site-config.json fontLinks: the Worker's CSP blocks fonts.googleapis.com/gstatic. Fonts are self-hosted in public/fonts and declared in app/globals.css. — why: QA found both designed web fonts blocked sitewide on every page (page.home.fonts). (from run_f590eb46-a25)
- 2026-12-03 · wrangler.toml [env.production.vars] NEXT_PUBLIC_SITE_URL must hold the site's own domain (https://bpmfindertool.com), not the workers.dev address — the production Worker's workers.dev→domain redirect in worker.mjs is a n — why: Deploy refused the version because the production vars still named the workers.dev host; fixed in worker.mjs + wrangler.toml (run of 2026-12-03). (from run_b83b84bf-c33)
- 2026-12-03 · An example track's credit must name the work, the creator, link to the work's own source page (not only the licence) and the licence in its visible text; the platform's real-use step reads it, and a native input[type=fil — why: run_2bf10167-42f blocked on the credit linking only to creativecommons.org and on the chooser finding no native file input, while the tool worked by hand. (from run_2bf10167-42f-infra-qa)
- 2026-12-03 · Bpm Finder 设计：方向改为「日光下的甲板」（深蓝绿色场 #15505e 加琥珀读数 #ffb703），不再用近黑加青柠；首页 h1 必须含 "BPM Finder" 关键词；check_design 的组件与邻近原则检查只认英文写的规则（secondary button、text input、slider 等字样）。 — why: 上一版的近黑加霓虹是套路外观；本轮 check_design 用中文写组件三遍不通过，改英文即过。 (from run_63f4b1a6-686-design)
- 2026-12-03 · A tool surface carries exactly one visible data-jtbd-action control, placed on the start control beside what it starts; the tap pad's is "tap", the analyzer's is its file/drop start. Two such buttons in one tool block th — why: run_5f587e62-183 blocked only on route-1:tool-duplicate-controls after every function passed end to end. (from run_5f587e62-183-infra-qa)
- 2026-12-03 · The platform's real-use run starts a tool by clicking its primary: an element matching [data-jtbd-action] (or .capability-actions button.primary) inside the tool's [data-capability] surface. A tool surface with none of t — why: Tap-tempo real-use run timed out in three rounds while the pad rendered results; it passed once the pad carried data-jtbd-action and a single tap kept state idle. (from run_5f587e62-183)
- 2026-12-02 · write_file refuses .cache/ paths (read_only): create scratch scripts with run_command (cat > .cache/x.mjs <<'EOF'). — why: Cost a turn writing the bpm trace script; .cache stays out of the repository either way. (from run_7181dcbb-d25)
- 2026-12-02 · bpm-analyzer QA samples assert the exact printed BPM on click-train fixtures (drop-wav 120.0, half-time pill 60.0): keep the Theil–Sen robust period fit in refinePeriod. — why: Least-squares period fit biased +0.9% and printed 121.1/60.5; the robust fit passes both samples on real songs too (better period estimation, no fixture-specific hacks). (from run_7181dcbb-d25)
- 2026-12-02 · Free-first launch: the free_first_entry_points check fails on `"action": "checkout"` inside content/*.json ctas too, not only on rendered data-shipsite-checkout anchors — neutralize both when sign-in/payments are unconne — why: Turn-1 fix removed only the PricingPage anchors; the failure came back next round until content/pricing.json ctas became plain links (cards already show "Checkout coming soon"). (from run_7181dcbb-d25)
- 2026-12-02 · open-collection 资产槽的 asset_plan 条目须写 license "open-collection"（不是 CC0），且每条必须带 2-5 个英文词的 fallback_query，才能通过 design 门。 — why: 三轮 check_design 修正后确定的可行写法；照抄可省下一轮检查。 (from run_a1b41c04-599-design)
