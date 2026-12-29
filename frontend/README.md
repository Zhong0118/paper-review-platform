# 校审前端

安装与真实后端联调见[根 README](../README.md)。在本目录执行定向验证。

```bash
VITE_DEMO_MODE=false node_modules/.bin/vitest run src/modules/school/ src/modules/result/ src/api/__tests__/session.spec.ts
VITE_DEMO_MODE=false node_modules/.bin/vitest run src/modules/review/__tests__/realWorkspace.spec.ts
node_modules/.bin/vue-tsc --build
VITE_DEMO_MODE=false node_modules/.bin/vite build
```

## 维护入口

- [路由](src/router/routes.ts)定义角色、页面和演示限制。[菜单](src/router/menus.ts)定义顺序及首页。纯演示页保留 `meta.demoOnly` 供守卫跳转，同时在动态导入处按构建开关排除页面和演示控制器。真实模式忽略并清除遗留演示会话。
- [公共布局](src/layouts/PortalLayout.vue)承载顶栏、导航和弹层背景锁。颜色与字体沿用[主题](src/styles/theme.css)，复用现有盲审提示、状态标签与表格偏好组件。
- [请求层](src/api/request.ts)统一处理令牌、续期和幂等键。[会话](src/stores/auth.ts)区分登录身份变化与同一会话的令牌更新。[错误判断](src/api/errors.ts)区分冲突与资源不可见。由页面负责反馈时，使用对应请求选项避免重复提示。只重读受影响的数据，不用新版本自动提交旧决定。
- [入口](src/main.ts)只在演示模式下注入场景服务。真实模式可以直接打开平台更正、专家评阅等页面，测试不需要预置占位服务。共用的类型和校验应放在对应业务模块。
- [业务模块](src/modules)按角色任务组织。异步切换论文或任务时丢弃上一对象的响应和确认框。演示测试显式使用 [demoMode](src/__tests__/demoMode.ts)，真实模式测试不得借用演示服务补齐缺失数据。
- [工作列表样式](src/styles/work-list.css)定义状态分组、计数、筛选和窄屏行布局。学校进度、平台派单和专家任务共用[列表工具栏](src/components/app/QueueToolbar.vue)。页面负责搜索范围、加载与刷新，时间选项保留较早未结任务可能被排除的提示。学校送审准备、候选专家和专家任务共用[列设置浮层](src/components/app/ColumnPreferences.vue)，按身份和表格分别保存偏好。

## 学校送审与结果

- 真实模式下学校和学生共用[格式检测](src/modules/thesis/pages/FormatChecksPage.vue)。学校从「材料检测规则」设置本校要求，「格式检测」默认批量，下载模板按文件名配对 ZIP 和 UTF-8 CSV。勾选「只看失败」后可逐篇带入学号和题名重检。学生只见单篇。检测码按登录学校自动加载，规则变更后刷新确认再提交。
- 「检测记录」仅显示当前身份的预检。完成后按篇下载 PDF。DOCX 可生成带批注的文字副本，打开历史记录后须重新选择对应原件或原 ZIP。预检不替换正式稿件，正式匿名 PDF 仍在论文流程中核验。
- [评审统计](src/modules/school/pages/ReviewStatisticsPage.vue)仅在真实模式供学校使用，入口是「审核业务 → 评审统计」或「评审进度 → 统计详情」。学院和学科可互查明细。「结果分析」沿用日期、批次条件，用[汇总后的分数和篇数](src/modules/school/reviewStatistics.ts)计算结论分布、总分均值和六维得分率。
- [接评分析](src/modules/dispatch/pages/ExpertStatisticsPage.vue)仅在真实模式供平台运营使用，分别显示专家人数和任务数。专家结构按服务端合并后的类别展示。两端使用[同一查询栏](src/components/app/StatisticsToolbar.vue)，按北京时间送出日筛选，默认全部日期，独立于列表的近一年偏好。学校端整页重载恢复默认范围。平台地图的顶部导航和页内返回均保留已查日期，链接日期缺一端、重复或无效时暂停查询，修正或重置即可恢复。
- 学校「评审统计 → 评审大屏」和平台「接评分析 → 接评大屏」直接使用已查询数据，日期改动后须先查询。使用[大屏框架](src/components/app/PresentationFrame.vue)进入窗口展示，可切换浏览器全屏。退出后保留原统计和焦点。
- 平台「接评分析 → 送审地图」打开[独立地图](src/modules/dispatch/pages/GeographyPage.vue)，已查询日期随地址同步。切换送评和接评，点地区或榜单查看高校。聚焦地图可用左右键选择地区，放大后可拖动。点「定位」居中查看[高校参考点](../backend/README.md#institution-points)，或点放大后当前省份内的标记同步到列表。重叠时通过列表逐所选择，复位回全国。数据大屏同步所选地区与高校。省级底图使用 [China-GeoData](https://github.com/Supeset/China-GeoData/blob/5822c4c0a0bdfd73327f9454976c8661bfd6ad9f/geojson/china_province_full.geojson) 的本地投影路径，保留[来源和 MIT 许可](src/modules/dispatch/components/provincePaths.LICENSE.txt)。浏览器不调用外部地图服务。
- 系统管理员在「租户与权限」的启用学校行选择「学院」查看和新增。学校在「成员与送审资格」开通或编辑学生时可选本校学院。归属改变后，重新查询统计时历史论文也按当前学院分组。
- [批次](src/modules/school/pages/BatchRulesPage.vue)的资格名单链接使用 `/school/members?batchId=…`。[成员页](src/modules/school/pages/SchoolMembersPage.vue)按本校数据验证目标、预选可分配的批次。草拟批次提示其他开放批次的资格占用，开放时服务端再次核对。归档遇到未完成论文时按该批次重读[收尾清单](src/modules/school/components/BatchCloseout.vue)。
- 成员与资格名单在本校完整数据上筛选，每页显示 10 行。按成员 ID 查个人跨批次资格，可叠加状态、批次及关键词。分配成功后按成员 ID 和批次精确定位。点「返回学生名单」或「学生」恢复原搜索和筛选，聚焦原学生，已不符合筛选时聚焦筛选栏。清除筛选可退出个人范围。写入成功后刷新失败只重读名单。
- [材料检测规则](src/modules/school/pages/SensitiveTermsPage.vue)沿用本校词表入口。匿名稿格式提示独立于匿名结论。学生编辑页及详情共用[检测记录](src/modules/thesis/components/MaterialCheckHistory.vue)，展开后按需读取，下载按记录编号重新授权。
- [送审准备](src/modules/school/pages/PreparationListPage.vue)通过轻量列表获取当前稿号和最近检测稿号。[筛选与分页](src/modules/school/usePreparationList.ts)只对所选时间范围的摘要操作。列表与详情通过论文编号衔接，详情和命令始终核对服务端版本与允许操作。未提交说明仅保留在本次页面的内存中，按论文、版本和用途隔离。
- [核验区](src/modules/school/components/SchoolReviewDesk.vue)承载结论与确认。[双稿阅读器](src/modules/school/components/SchoolManuscripts.vue)管理模式、物理页和滚动，学生、学校和专家共用[页码与缩放](src/components/app/ManuscriptControls.vue)和 [PDF.js 单页渲染](src/components/app/ManuscriptPage.vue)。学校按授权文件编号取件，专家只传本任务已授权的匿名 PDF。学生和学校可从[匿名检测报告](src/components/app/SensitiveFindingPanel.vue)点击无法提取文字的页码，定位到匿名稿物理页。报告过期后隐藏旧页码。高亮支持多个文本片段、排版空白和同页重复命中。题名前的「题名待核对」与「题名未能核对」分别代表未找到文字和证据不足。可查看登记题名并进入该篇核验，过期报告不能作为判断依据。
- 学生自查可按页勾选正文命中，在[匿名版替换预览](src/modules/thesis/components/RedactionPreview.vue)核对星号和排版。只有确认才替换，成功后重读新绑定并复检。重检中断可单独重试检测。上一版沿用材料如需改写，先重新上传并检测。学校可退回修改，无法代改。
- 双稿默认同页。遇到封面差异，在原稿标题栏输入对应物理页码或用两侧箭头调整。此后顶部翻页、检测定位以匿名稿为准，原稿跟随页差。切换单稿时显示该文件页码。可点「恢复同页」清零，退出核验、更换版本或重新绑定文件也会清零。正文聚焦后左右键翻页，有横向滚动时保留平移。适宽、整页与手动缩放共用一套控制，切换时尽量保持同一阅读位置。
- PDF.js 按需加载。生产部署保留完整构建目录，包括同源 worker 以及 `pdf-reader/` 中的中文映射、字体、WASM、色彩配置与许可文件。不转发论文到外部阅读服务。窄屏首次加载仅取匿名稿，切换论文会取消旧请求并释放文档。按栏宽和可用高度缩放，人工核查提示放在两栏对齐的标题行，避免滚动条变化反复触发绘制。
- [评审进度](src/modules/school/pages/ReviewProgressPage.vue)在服务端状态范围内按批次、题名、编号、学生或任务化名查找，可单看逾期和待重新派单的论文。同一标签页从单篇返回时恢复本次筛选，搜索词仅保留在当前登录用户的内存中。近一年之外仍有待办时，进度和结果页显示相应的全校篇数，可切回全部时间和状态。
- [结果处理](src/modules/result/pages/ResultProcessingPage.vue)按题名、编号、批次或学科查找。切换批次筛掉当前论文时需重新选稿。指定结果的队列和详情都需匹配该论文。首次发布前允许确认更正，确认后重新核对再发布。切换时保护未提交意见，发布成功后重新读取有效版本。
- [批次收尾](src/modules/school/components/BatchCloseout.vue)按全批次核对。批次页用 `closeout` 与 `group` 记录批次和事项分组，返回时按当前获授权的名单重新读取，保留刚刚办空的分组。单独打开某篇时仍提供完整列表入口。

## 管理与指导

- [租户管理](src/modules/system/pages/TenantPermissionsPage.vue)可先预览和导入官方目录，选定院校后单独开通学校及首位管理员。按当前学校刷新名单，用用户名和编号核对同名账号。暂停学校期间名单只读，恢复学校不会自动启用已停用的账号。最后一名启用管理员受页面与服务端双重保护。
- 学校通过[学科设置](src/modules/school/pages/SchoolDisciplinesPage.vue)切换学科范围与专业目录。[词表](src/modules/school/pages/SensitiveTermsPage.vue)始终按完整集合和读取时的版本保存。
- [专家库](src/modules/expert-management/pages/RealExpertLibraryPage.vue)按姓名、账号、单位、资格和接单状态就地筛选，高级条件点击应用后生效。保存后可定位记录或清除筛选再查看，刷新失败只重读。账号启用、资格通过且开放接单的专家可以前往派单。具体论文的可派资格以服务端核验为准，任务负荷供运营参考。
- [更正面板](src/modules/result/components/RealCorrectionPanel.vue)按角色读取申请，平台按任务号或申请号查找。审批只操作当前申请和读取到的版本。专家直接编辑获批更正，原意见可展开。学校对照变动，可展开未变项。待确认申请的原结果与当前结果匹配时才标注对应的发布版号，不能以申请版本代替。切换、刷新和离开时保护未提交的意见。

## 派单、评阅和反馈

- 平台按跟进情况筛选待重新派单、逾期和延期待审。拒邀后席位空缺走重新派单，在途改派会结束原任务及待审批资格。点击论文行的「审批延期」定位到该任务，顶部审批数和「全部待审」覆盖全部时间。已结束的未审批申请只能查看。
- 专家在邀请详情和接单确认中核对接单截止与接单后评阅天数，在本人任务行展开[延期记录](src/modules/dispatch/components/ExtensionPanel.vue)。北京时间填写新截止，驳回后可重新申请。获批前仍按原截止计算，获批后刷新任务期限。逾期不会直接关闭接单或评阅入口。
- [派单页](src/modules/dispatch/pages/DispatchWorkbenchPage.vue)按服务端范围加载队列，再在本次结果内搜索。[队列表](src/modules/dispatch/components/DispatchQueueTable.vue)只负责展示和选择。从专家库进入时，`?expert=` 仅按 ID 缩小当前论文的候选范围，显示不可派原因，未匹配时不替换人选。需手动勾选并确认。切换论文或退出专家筛选会清空勾选与确认，过期响应丢弃。
- [专家任务](src/modules/review/pages/ExpertTasksPage.vue)在本人匿名任务内跨组查找。[评阅页](src/modules/review/pages/ReviewWorkspacePage.vue)在同一表单中定位分值和评语，继续由原有草稿版本检查、保存与最终确认控制提交。
- [专家阅读区](src/modules/review/components/RealAnonymousDocumentPane.vue)先核对任务号，再取匿名版。默认适宽，可输入物理页码、缩放或在新窗口阅读。正文聚焦且无横向滚动时可用左右键翻页。渲染失败可用本次已取的文件重试，取件失败则重新获取授权清单。退出释放文件地址并中断在途下载。同一登录返回任务列表再进入时，仅在内存中按任务和文件恢复页码，刷新页面后回到首页。
- [阅读授权复核](src/composables/useReadingAccess.ts)用于专家在评任务和学校核验区。页面可见时每 30 秒复核，窗口重新获得焦点、标签页恢复可见或从浏览器历史恢复时也检查。后台隐藏正文并中断在途复核。专家核对任务与匿名文件，学校核对当前版本与文件绑定。正常检查不重载 PDF 或草稿。
- 临时故障或定时请求遇到访问令牌过期时暂停正文，可重新验证。定时请求不自动续期。明确拒绝或材料变更时关闭旧阅读区和相应操作，释放页面持有的文件。网络、页面冻结和浏览器调度会影响检查时机，外部窗口和已保存的副本无法远程收回。服务端每次取件仍需校验对象权限。
- [专家任务映射](src/modules/review/task.ts)供列表、邀请和评阅共用，接单共用[确认框](src/modules/review/components/AcceptTaskDialog.vue)。接拒期间改派或被另一窗口办理时，旧操作失效，返回任务列表核对。真实[评分](src/modules/review/scoring.ts)和更正使用冻结的维度与上限，演示默认模板不用于补齐缺失的真实规则。
- 草稿保存未确认时可重试，先核实同一版写入，再保存后续输入。正式提交后保留本人只读意见，顶部可跳到更正申请与记录。
- [我的论文](src/modules/thesis/pages/StudentDashboardPage.vue)可按题名、盲审编号、批次名称或专业搜索。刷新资格保留搜索条件，暂停资格或关闭新增后仍按已有稿的编辑权限显示「继续编辑」。本批有效稿被时间范围隐藏时，依据本人资格中的 `active_thesis_id` 显示「查看本批论文」。点击后清除筛选、切换到全部时间，重读列表并打开对应稿件。
- 新建页重新读取资格并显示批次名称和代码。创建时提交 `expected_batch_id`。换批冲突时保留题目和关键词，标明原批次失效，刷新后须重新选择专业。已存在有效稿时提供打开该稿的入口。已有稿编辑只读取原稿身份与批次。
- [学生编辑](src/modules/thesis/pages/ThesisEditPage.vue)沿用公开退回说明与历史身份快照。保存草稿、处理 PDF 前的保存与提交共用按版本绑定文件的逻辑。检测匿名稿只绑定所选匿名稿，未上传的原稿仍触发离开提醒。清空选择不删除服务器材料。
- [学生结果](src/modules/result/pages/StudentResultPage.vue)优先打开指定论文，未指定时优先显示已发布论文。学生和[导师](src/modules/result/pages/SupervisorResultPage.vue)共用生效版摘要、匿名意见和分项评分，未收录的分值不计作零分。导师刷新时保留仍在筛选范围内的选择，不展示学生异议。
- 学生端区分查看旧版异议答复和对当前版提出异议。提交已获回执但读取失败时，仅重读原论文的结果与异议。[学校异议处理](src/modules/school/pages/ObjectionWorkbenchPage.vue)按异议编号展开对应版次，核对论文、异议和版号后展示，保留未提交答复。查不到原版时不能用当前结果替代。
