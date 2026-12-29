# 校审 API

依赖安装、开发库迁移、虚构数据与完整验证见[根 README](../README.md)。单独测试示例从仓库根执行，仅使用本机 5433 的 `paper_review_test`。

pytest 数据库夹具、验收服务和统一检查脚本共用[测试库目标校验](scripts/local_test_db.py)。`DATABASE_URL` 须指向 `127.0.0.1:5433` 或 `localhost:5433`，夹具只用同实例的 `postgres` 检查或创建专用测试库，测试和迁移使用 `paper_review_test`。显式配置的迁移、业务和认证连接也须指向该测试库。请勿设置覆盖目标的 URL 参数、`PGHOSTADDR` 或 `PGSERVICE`。

```bash
STORAGE_ROOT="$(mktemp -d)" backend/.venv/bin/pytest -c backend/pyproject.toml -q \
  backend/tests/test_health.py backend/tests/test_objections.py
```

- [路由入口](app/api.py)统一注册业务接口与存活、就绪探针。接口形状可从本地服务的 `/openapi.json` 核对。
- [会话](app/db/session.py)区分认证与业务连接。[迁移](alembic/env.py)使用迁移身份。一般功能测试与[受限角色测试](tests/conftest.py)覆盖的权限边界不同，涉及租户和材料时须同时验证。
- API 业务连接与隔离验收的业务连接均通过 asyncpg 设置会话级 `jit=off`，减少短查询在 RLS 条件下的编译耗时。不会改写数据库实例、迁移或认证连接的配置。列表性能评估需使用受限业务角色。
- 系统管理员通过 `GET /system/tenants` 一次读取学校、根组织与启用管理员人数。仅统计成员关系启用且账号有效的校方管理员。暂停学校不改写账号状态，暂停期间不能管理校内账号。停用时在学校锁内复核，拒绝停用最后一位启用管理员。
- 系统管理员在 `/system/tenants/{tenant_id}/colleges` 查询或新增启用学校的学院。新增须带幂等键，传入 `external_id` 和 `name`，同校编号和名称均不可重复。学校只能读取 `GET /school-admin/colleges` 的本校启用列表。学生开通和编辑可指定 `organization_id`，不传时分别使用根组织、保留原归属。编辑继续校验 `expected_updated_at`，归属变更写审计。联系方式省略则保留，显式传 `null` 清空。
- [迁移 0044](alembic/versions/0044_pdf_match_terms.py) 新增可空的 `thesis_versions.pdf_keyword_hashes`。仅新提交的非阻断稿件从匿名 PDF 前 8 个物理页的可靠文字中读取独立的中英文关键词行，每页最多检查前 12,000 个字符。最多记录 20 个归一化词的 SHA-256 匹配指纹，不保存正文或把指纹发给客户端。指纹仅供完整标签比对，仍按论文数据保护。未提取到词的旧稿与扫描件沿用登记资料。匹配时优先保留原分，再以完整词匹配专家方向或关键词，来源标为 `anonymous_pdf`，补充词去重，保留各类计分上限和派单时复算。
- [迁移 0043](alembic/versions/0043_expert_profile_changes.py) 新增专家资料变更表，强制行级隔离，单人最多一件待审核。两项新迁移均在回退会丢失对应记录时阻止降级。备份恢复演练按 45 张业务表核对。
- [迁移 0042](alembic/versions/0042_format_check_runs.py) 新增 `format_check_runs`，仅当前学校、角色和账号可读写本人记录，业务登录只授予查询与新增。存在记录时拒绝降级。升级依赖含 python-docx 和 lxml。
- [独立预检](app/modules/thesis/format_runs.py)使用 `GET /format-checks/rules` 读取本校公开格式规则和版本检测码，不返回敏感词表。`POST /format-checks` 使用幂等键和 multipart 字段 `code`、`file`、中文 `title`、可选 `english_title`，学校可带 `student_no`。批量仅学校，传平铺 ZIP 和 `roster`（UTF-8 CSV，列为学号、中文题名、英文题名、文件名，英文可空）。最多 20 篇，单篇或 ZIP 最大 50 MB，CSV 最大 1 MB，上传另受服务配置限制。解压合计最多 100 MB。规则变化返回 409。
- `GET /format-checks` 分页列出本人历史。`GET /format-checks/{id}` 读取快照。行号按原清单从 0 起算，失败行不生成报告。`GET /format-checks/{id}/{index}/report.pdf` 下载当时的报告。仅 DOCX 支持 `POST /format-checks/{id}/{index}/annotated.docx`，传原件或原 ZIP 到 `file`，核对摘要后为普通 DOCX 原稿副本添加批注。纸张问题锚定对应分节的首个可用正文段落，其余无法定位的问题注明范围。含外部资源或不支持的结构时改为明确标注的纯文字副本。保存清单字段、摘要、规则与检测结果，不留原件或正文。PDF 核对前两页题名，DOCX 核对前 30 个非空正文段落，分页须用定稿 PDF 确认。
- [迁移 0041](alembic/versions/0041_student_college.py) 保留原行级策略和本人写保护，授予业务角色成员表 `organization_id` 单列更新权限。核对 `student_college_guard` 已启用，归属变更限本校学校角色、本校学生、同校启用学院。迁移不重写成员，降级收回权限并移除新触发器，不还原已调整的归属。
- 学校专属 `GET /school-review/statistics` 可同时传 `start_date` 与 `end_date`（YYYY-MM-DD），按北京时间送出日筛选，省略则含全部日期。一次查询返回 `as_of`、按批次、学院、学科聚合的 `rows` 和仅按批次聚合的 `analysis`。取当前轮次最新正式发布，结论缺失保留发布计数。总分和完整六维分开统计样本篇数及分数合计，不返回逐篇或专家信息。详见[统计口径](../docs/CURRENT.md#r12-statistics)。
- 平台运营专属 `GET /platform-review/expert-statistics` 只接受上述送出日期条件，统计全平台有效轮次中的评阅中和已交回任务。各维度按去重专家人数计数，不返回姓名、单位名或交叉表。少于 3 人时只显示总量，小组按[合并规则](../docs/CURRENT.md#r122-statistics)处理。两项统计均禁止缓存。
- 平台运营专属 `GET /platform-review/geography` 只接受同样的日期条件，禁止缓存。一次查询分别汇总送评篇数 `sending` 和接评任务数 `receiving`，不关联展示两端。`total` 为所有可见地区的 `count` 之和加未匹配量 `unmatched` 和保护量 `withheld`。各地区的 `unit_count` 表示高校数，`units` 为空时仅展示地区合计。名录匹配、人数门槛及精度见[地域口径](../docs/CURRENT.md#r123-screen)。
- 学校的 `/school-review/preparation-queue` 和 `/school-review/result-queue` 提供选稿和统计摘要。材料、授权操作和提交所需版本必须重新读取单篇详情。学生提交异议使用 `expected_publication_no`，同一请求重试沿用原幂等键。
- 学校 `/school-review/progress` 和 `/school-review/result-queue` 均提供批次 ID、名称和代码。进度中的 `needs_reassignment` 仅指当前轮次有拒邀或取消且仍待派单，切到待派状态也可识别。学校只见任务化名。
- 以上两张列表在 `time_scope=past_year` 时通过 `X-Earlier-Pending` 返回早于北京时间起点的本校待办篇数，不叠加列表筛选。进度统计已送出且仍待派或在评的论文。结果统计可首次发布或待学校确认更正的论文，更正处理中不计入。指定论文或查询全部时间时不计算，原列表和状态指标的口径不变。
- [迁移 0040](alembic/versions/0040_review_privacy.py) 将完整评阅检查回执移入 `review_check_receipts`，仅所属专家可读。原结果与更正表保留匿名摘要，学生与导师通过发布快照读取。更正请求的 `requested_by` 和流程事件的 `actor_id` 不授予业务登录读取。旧更正缓存同步移除私有字段，降级不重新暴露缓存指纹。签收原值由独立回执保留。
- 升级前停写、保存可恢复备份，并核对迁移、业务、认证三种登录。迁移时配置与应用一致的 `BUSINESS_DATABASE_URL`，使列授权落到正确角色。先升级数据库再同步切换应用，旧版对更正和流程事件的整行查询会失败。核对 RLS、列授权、历史回执和跨角色发布后再开放办理。
- 学校退回理由可引用当前匿名报告中的物理页，按页去重，超过 10 页时列前 10 页及总数。引用时携带 `expected_report_id`，报告或依据变化返回 409。手工退回可不引用。退回生成新稿，学生可复检，沿用的旧文件如需在线替换仍须本人重新上传。
- [匿名稿替换](app/modules/files/transform_service.py)沿用 PDF 转换表和两阶段确认。学生本人对当前可编辑草稿执行检测后，以 `POST /theses/{id}/pdf-redactions` 提交幂等键、`expected_version`、`file_id`、`report_id` 和 1–50 个不重复的 `finding_indexes`（原报告数组从 0 起算）。只返回当前有效的学生自查报告编号给草稿本人。已提交后的校方核验编号仍不在学生论文详情中返回。
- 生成前、生成后和应用时校验当前匿名文件、最新自查报告及本校规则。页码和词取自服务端报告，转换记录不另存命中词或上下文。仅可靠正文页可选，具体限制见[转换容器](pdf-worker/README.md)。使用 `POST /pdf-transforms/{id}:cancel` 放弃预览，或携带 `If-Draft-Revision` 调用 `POST /pdf-transforms/{id}:apply`。换稿后旧报告失效，客户端读取最新绑定并单独发起检测，提交仍由服务端复检。
- [迁移 0039](alembic/versions/0039_retry_pdf.py) 将 PDF 转换请求唯一性限定在未取消记录。同一幂等键返回原操作当前状态，取消后换新键可按相同页码重新生成。存在相同摘要的重做记录时，旧唯一约束会拒绝降级，不要删除历史记录来强制降级。
- [迁移 0038](alembic/versions/0038_material_format_rules.py) 为 `tenant_sensitive_terms` 增加 `format_rules`，默认无格式要求。保留原有授权、匿名材料绑定和词表筛选。先升级数据库再更新应用，存在格式配置时拒绝有损降级。
- 学校审核员通过 `GET/PUT /school-admin/sensitive-terms` 维护词条和格式要求，共用 `expected_version`。省略 `format_rules` 保留原值，传空对象清空。可分别指定 `min_pages` 和 `max_pages`（1–1000）、`require_a4`、`required_texts`（最多 10 项，每项 2–40 字）。按物理 MediaBox 和 UserUnit 判断 A4，横竖均可，每边容差 2 mm。必含文字逐页对照，统一 Unicode NFKC，忽略空白、格式控制符和大小写。扫描页无法可靠判断时提示人工核对。
- 学生本人通过 `GET /theses/{thesis_id}/sensitive-checks` 倒序查询检测记录（`offset` 默认 0，`limit` 默认 10、最大 50），通过同路径下的 `/{report_id}/report.pdf` 下载存档结果。只读本次检测快照，响应禁止缓存。最新记录还须匹配稿件、匿名文件、输入和规则版本才标为当前。身份命中仅在下载件上显示类别与位置，PDF 不含正文片段或词条说明。
- [迁移 0037](alembic/versions/0037_expert_subdisciplines.py) 给专家档案增加 `secondary_disciplines`，旧档案默认空数组。先迁移再升级应用。存在绑定时拒绝降级。原 CSV 列不变，导入预览和确认均拦截会移除绑定上级的变更。
- [迁移 0036](alembic/versions/0036_dispatch_matching.py) 增加平台按学科共用的首次邀请规则表。业务连接须在平台运营身份下才能读写，禁止删除。有配置时拒绝降级。升级前保留备份，先升级数据库，再同步更新后端和前端。
- [迁移 0035](alembic/versions/0035_objection_publication.py) 增加异议的 `publication_no`。服务端核对有效发布后写入，禁止改写。旧记录返回 `null`，不按当前发布推断。学校列表另返回查询时的 `current_publication_no`，不返回旧快照。升级须先迁移，已有异议版号时拒绝有损降级。
- 学校审核员用 `GET /school-review/objections/{objection_id}/publication` 核对本校该异议绑定的匿名发布内容。学校和版次由服务端确定。跨校、未记录版次或找不到对应发布时返回 404。历史核对不附带更正记录、内部结果编号或评语检查摘要，学生和导师的结果接口仍只读生效版。
- 学生论文列表和详情共用批量组装逻辑。按论文所属批次匹配资格，按稿件版本归集材料，检测记录保留过期判断。已完成论文提供 `VIEW_RESULT`，未结异议只影响 `SUBMIT_OBJECTION`。读取结果仍由发布接口核验权限。学校成员页用 `GET /school-admin/eligibilities` 获取本校所有批次资格，原有按批次接口仍可用。
- `GET /me/eligibility` 返回当前资格所属批次的 `batch_id`、`batch_name`、`batch_code` 和 `active_thesis_id`。未分配时批次编号和代码为空。只查本人在本校、本批次未放弃且未终止的论文，没有有效稿时返回 `null`。列表时间范围不影响该字段。
- `POST /theses` 接受可选的 `expected_batch_id`。服务端锁定并核验当前资格后比对，换批返回 409 `VERSION_CONFLICT`，不返回其他稿件编号。此参数不能用于选择任意批次。旧客户端省略时仍按当前有效资格创建。暂停资格和关闭新增仅限制新建，已有稿操作按原稿授权判断。
- 学校结果队列包含批次、学科和更正状态，学校按 `GET /school-review/corrections?thesis_id=…` 核对可见更正。待确认时阻止首次发布。在首次发布前激活更正递增论文版本，旧版本的发布命令冲突。已发布后激活更正则追加发布快照。
- `GET /school-review/result-queue` 每篇附 `quality`，只返回分数 `total`、按冻结规则计算的档位代码 `outcome`、对应生效版本的检查代码 `check_codes`。待发布取当前汇总，已发布取最新发布快照，更正待确认时仍取原版。无匹配来源时 `quality` 为空。未检测时 `check_codes` 为 null，无提示时为 []。本校限定、时间范围和按论文编号查询沿用同一队列，检查原文、命中次数及历史指纹不进入列表。
- `GET /platform-review/dispatch-rules` 返回平台学科目录及规则。未配置时版本为 0，等待 0 分钟，仍要求学科一致。`PUT` 同路径接受 `discipline_code`、`expected_version`、`wait_minutes`（0–10080 整数）和 `require_match`（布尔）。仅平台运营可用，支持 `Idempotency-Key`。配置变更按学科加锁、递增版本并记录审计。恢复默认不清除版本。已配置的停用学科保留入口，供在途论文调整。
- 队列仅在已配置时附带 `matching`。计时从学校确认送出建立轮次时开始，仅作用于 `CREATED`，修改等待时间沿用原起点。`waiting` 为真时没有派单动作，仍归入 `WAITING` 待派统计。`ready_at` 与响应头 `X-As-Of` 用于安排下次刷新。到期不自动邀请。候选返回的 `matching_version` 须作为 `expected_matching_version` 回传给派单和改派，缺失或过期返回 409。要求命中时，按现有排序规则复算分数，至少命中一项研究方向或关键词。拒邀再派和在途改派仍执行当前匹配限制。
- `GET /platform-review/dispatch-queue` 的 `needs_reassignment` 与学校待派语义一致。`pending_extension` 指当前在评任务有待审延期，`X-Pending-Extensions` 统计全部时间的可处理申请。审批记录的 `actionable` 表示可处理，目标时间已过时 `can_approve` 为假，仅能驳回。决定时仍在锁内重新检查。
- 平台运营使用 `GET /platform-review/experts`，可按 `secondary_discipline` 完整名称和同一条绑定的 `discipline_code` 筛选。`profile_status` 支持 `missing`、`unchecked`、`stale`、`pending`，分别对应资料缺项、无维护时间、距维护已满 365 天、变更待审核。导师资格为否不算缺项。资料提醒见 `profile_alerts`。
- 专家用 `GET /expert/profile` 查本人资料与最新申请，`POST /expert/profile/changes` 带版本、学科、二级学科、研究方向和关键词。平台用 `POST /platform-review/expert-profile-changes/{id}:review` 提交当前专家版本、决定和专家可见的理由。两次写入均需幂等键。审核通过才更新匹配字段；资料已变更时只能退回重提。单位职称、资格与回避仍由平台单独维护。
- `PATCH /platform-review/experts/{expert_id}` 按版本更新。二级学科为至多 20 个 `{discipline_code, name}`，省略保留原值，空数组清空。明确传 `confirm_profile: true` 时，即使资料无变化也更新维护时间并记录审计。核对不会授予专家资格。
- 候选按可派优先、规则分降序、同分参考数降序、在途任务少者优先、专家 ID 排序。计分方向和关键词各取最多 5 项。同分参考使用论文所属学科的 `secondary_matches` 和方向与论文关键词重合的 `direction_keyword_matches`，排除已计分标签后去重。严格匹配仍须规则分大于 0。
- `GET /platform-review/dispatch-candidates` 按论文批量读取专家身份和回避关系。账号状态和角色授权期限与登录共用判断。无效身份不进入候选，其他限制通过 `unavailable_reasons` 解释。指派或改派时锁定专家后再次核验版本、身份、资格、接单状态、学科和回避。
- 专家任务列表和邀请接口仅在待接单且配置了评阅期限时返回冻结的 `review_days`。在评任务有延期记录时，列表返回 `extension_status`，待审或获批优先于历史驳回。学校只读有效截止，不返回延期状态、理由或审批记录。
- `POST /expert-tasks/{id}/review-checks` 与 `POST /expert-corrections/{id}/review-checks` 仅供本人在可编辑阶段检查。预检和两类正式提交都要求总体评价、主要问题和修改建议非空，缺项返回 422。草稿可缺项。位置按原文 Unicode 码点计数，左闭右开。同稿重复句的 `related` 仅指本稿另一位置。
- [评语主题检查](app/modules/review/comment_relevance.py)随预检和提交重算。评阅中只比对当前授权的匿名题名和可提取页，更正只比对匿名题名。明确主题缺少相同词组时提示 `REVIEW_TOPIC_MISMATCH`，需复核或修改。无法比对或一般性意见不按跑题处理。仅本人可见检查依据和页数，学校只见匿名类别及计数，不作语义或 AIGC 结论。
- [评语试用词表](data/review-checks-v1.json)由运行时与交付预检共用校验。正式提交重算检查，有提示时按类别确认。过期确认返回 `CHECK_ACK_REQUIRED`，客户端保留输入并重新检查。学校检查摘要只含类别、计数、公共规则版本和时间，不含个人历史指纹。范围见 [R11.3](../docs/CURRENT.md#r113-评语质量检查已本地复验)。
- [业务模块](app/modules)内的服务校验角色、对象归属、状态与版本。论文阶段由工作流负责，正式评阅与发布采用不可覆盖的记录。修改结果字段同时核对学校、学生和导师投影及旧发布兼容性。

<a id="institution-points"></a>

## 送审地图的高校参考点

`GET /platform-review/geography` 在已允许展示的 `units[]` 中按需附加 `point.longitude`、`point.latitude`（WGS84）。送评按租户绑定代码，接评按当前专家单位唯一匹配启用名录，再按代码、单位全称、省份精确查找本地快照。无坐标的单位省略 `point`。小样本保护先于查点，受限省份不提供任何单位明细。服务端不查询外部地图，也不提供逐篇定位。

[点位快照](data/institution-points.csv)独立于教育部名录，使用 Wikidata [学校标识码](https://www.wikidata.org/wiki/Property:P10472)和[地理坐标](https://www.wikidata.org/wiki/Property:P625)，[结构化数据采用 CC0](https://www.wikidata.org/wiki/Wikidata:Licensing)。末列保留来源实体编号。数据仅供平台内部参考，不能从标称坐标粒度推断实际精度。公开展示、指定校区和校址核验另行处理。

更新时按[生成脚本](scripts/build_institution_points.py)中的查询导出原始 CSV，使用所列版本的省、市边界文件。在仓库根目录执行下列命令，先检查差异再替换快照。无需提供业务数据。

```bash
backend/.venv/bin/python backend/scripts/build_institution_points.py \
  wikidata.csv china_province_full.geojson china_province_city_full.geojson > points.new.csv
diff -u backend/data/institution-points.csv points.new.csv
```

只收录普通高校名录中校名和标识码一致、标称粒度不大于 0.001° 的记录。学校标识码、来源实体和保留六位小数的坐标都须唯一。点须在登记省、市范围内，直辖市检查市界。多点歧义、跨市校区或缺少匹配边界时不选点。更新后执行交付预检并重启 API 清除旧快照缓存。

## 离线账号维护

[维护命令](scripts/admin_maintenance.py)独立于 API。先按[放行门禁](../docs/superpowers/specs/2026-09-28-pilot-deployment-gates-design.md)确认目标环境、操作窗口、核身结果与交付渠道。停应用和后台任务，关闭连接池并阻止服务自动重连。脚本检查当前数据库的其他客户端连接，包括空闲连接。连接检查不能证明所有进程都已停止。

在受控终端从仓库根运行。仅向离线进程注入 `MAINTENANCE_DATABASE_URL`，驱动为 `postgresql+asyncpg`。使用专用维护登录或 DBA，由管理员核定所需表权限和跨 RLS 维护权限。命令不读取应用连接作为后备，不给业务、认证或迁移登录提权。不要把维护连接放入应用配置。下面只展示参数形式，数据库、账号和姓名均须由操作者核实，非默认 schema 请另加 `--schema`。

```bash
backend/.venv/bin/python backend/scripts/admin_maintenance.py --help
backend/.venv/bin/python backend/scripts/admin_maintenance.py bootstrap \
  --database "$TARGET_DATABASE" --role system_admin --username "$LOGIN_NAME" \
  --display-name "$DISPLAY_NAME" --confirm-offline
backend/.venv/bin/python backend/scripts/admin_maintenance.py reset-global-password \
  --database "$TARGET_DATABASE" --role expert --username "$LOGIN_NAME" --confirm-offline
```

- `bootstrap` 只建立每个管理角色的首个账号。另一次以 `platform_reviewer` 和对应负责人的账号、姓名开通运营人员。补齐六个基础角色，不创建示例账号、院校或论文。登录名已存在或该角色已分配时拒绝。
- `reset-global-password` 仅接受 `system_admin`、`platform_reviewer` 和 `expert`。核对现有有效角色，排除学校成员，专家须有对应档案。新密码由终端隐藏输入两次，长度为 12 至 128 个字符。禁止通过参数、工单或日志传递密码。
- 成功输出审计追踪号。将其关联到受控维护记录，按已确认渠道交付，撤销临时维护凭据后恢复服务。结果不明时先核对审计和目标账号。重置、认证版本递增、刷新会话撤销、审计同事务完成。
- 在线学校与成员管理的含密码请求使用以 `h1:` 标识的 HMAC 摘要，保留旧回执的只读兼容。轮换 `JWT_SECRET` 后旧密钥签发的此类回执无法匹配，应先核对操作结果，避免重复办理。
- 验收服务在临时 schema 与目录中运行，使用受限身份和依赖覆盖。测试结束只清理本次创建的资源。正式环境另按[放行门禁](../docs/superpowers/specs/2026-09-28-pilot-deployment-gates-design.md)核验。
