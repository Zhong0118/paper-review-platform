# 百杰校审平台

第三方多校论文送审与双向盲审平台。

真实模式覆盖学校开通、成员和批次配置、学生提交、匿名核验、派单、专家接拒与评阅、学校发布、学生和导师查阅，以及异议答复与版本更正。首批试点使用平台账号，每篇安排一名专家。学校在线下验收修改稿，接单超时和评阅逾期由运营人员处置。

- [当前功能、角色路径与优先级](docs/CURRENT.md)
- [规格、验收记录与历史文档](docs/README.md)
- [开发约定](AGENTS.md)和[领域术语](CONTEXT.md)

## 本地运行

工具链与 [CI](.github/workflows/check.yml) 对齐，使用 Python 3.12、Node.js 24.12、pnpm 12.5 和 Docker。PostgreSQL 16 使用本项目的 `paper-review-postgres` 容器，宿主机 **5433**。开发库为 `paper_review`，隔离测试库为 `paper_review_test`。请勿连接其他项目的 5432。

```bash
docker compose up -d postgres
```

在新建的本地开发库初始化后端，种子仅供虚构数据使用。

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
test -f .env || cp .env.example .env
alembic upgrade head
python -m app.seed
uvicorn app.main:app --reload --port 8000
```

另开终端，在仓库根启动真实前端。

```bash
cd frontend
pnpm install --frozen-lockfile
VITE_DEMO_MODE=false pnpm dev
```

PDF 转换与全量测试需要 Docker Linux 容器。在仓库根按[转换环境说明](backend/pdf-worker/README.md)构建工作镜像。R13.3 使用 `paper-review-pdf-worker:6.19.0-r133`，已有旧镜像的环境也需构建新版本，再更新后端。

```bash
backend/.venv/bin/python backend/scripts/build_pdf_worker.py
```

## 开发检查

确认 Docker、数据库容器和工作镜像可用。不要同时运行多份后端全量检查，部分验收测试会核对执行前后的完整临时 schema 集合。

```bash
./scripts/check.sh
```

[统一脚本](scripts/check.sh)校验本机 5433 与测试库目标，依次运行后端 pytest、前端 Vitest、vue-tsc 和真实模式构建。前后端的定向命令见[后端说明](backend/README.md)和[前端说明](frontend/README.md)。本地结果与远端 CI 分别记录。

## 隔离验收环境

验收入口只接受本机 5433，并在 `paper_review_test` 中创建单次临时 schema；需要后端 dev 依赖。仓库根执行：

```bash
backend/.venv/bin/python backend/scripts/acceptance_server.py --scenario pilot --port 8011
```

`--scenario` 支持 `empty`（默认）、`accepted`、`published`、`operations`、`pilot` 和 `tender`。服务只监听 `127.0.0.1`，启动时输出本地地址、场景、资源 ID、临时存储路径及非敏感对象 ID。不会输出令牌或密码。

`pilot` 通过真实 API 建立两个开放批次、20 篇虚构论文、10 名专家和两位学校审核员。初始化需要生成 PDF 并走真实审核流程，等服务显示启动完成后再登录。本场景全部账号使用隔离测试密码 `PilotOnly!2026Test`。

| 角色 | 验收账号与起点 |
|---|---|
| 学生 | `student.lin` 查异议，`trial.s02` 查退回重提，`trial.s09` 按意见修改，`trial.s11` 查更正前后结果。另有 `trial.s21` 已获资格未建稿，`trial.notyet` 已开户未分配 |
| 学校 | `school.wang`、`trial.school` 核对批次、资格、匿名材料、送出、发布、异议与更正。收尾清单可定位未完事项 |
| 平台、系统管理 | `platform.chen` 派单，`admin.system` 维护学校和权限 |
| 专家、导师 | `trial.expert1` 接收拒绝后的再派任务，`expert.zhou` 继续评阅，`supervisor.zhao` 查已发布结果 |

<a id="tender"></a>

**招标演练与页面联调**　把上述启动命令中的 `--scenario pilot` 改成 `--scenario tender`，沿用同一批隔离账号及密码。先准备[PDF 转换镜像](backend/pdf-worker/README.md)。样稿目录见终端 `sample_dir`，随本次服务一起清理。重启后生成新的编号，按题名和账号查找。测试中涉及的高校取自随库名录，人员、稿件和评审关系均为虚构。

| 账号 | 可复现的操作 |
|---|---|
| `school.wang` | 评审进度隐藏学生列并拖动任务列，切换近一年，10 篇变 9 篇。格式检测批量上传「论文.zip」及「学生信息.csv」，下载报告和批注。送审准备点「分布式存储」题名前警示，核验后选退回修改，带入敏感词页码并确认 |
| `trial.s19` | 继续编辑查看学校意见，复检后重选「匿名稿.pdf」，勾选两处预览替换，核对题名仍有警示。改用「修订匿名稿.pdf」复检并提交，切回学校确认 V2。单篇检测可用「待批注.docx」 |
| `trial.s20` | 编辑已有草稿，两个材料栏均用「三页正文.pdf」。匿名稿提取 1-2 页，删除第 2 页，与「附录.pdf」合并，两份页码均填 1。每步预览确认，最后检测应为 2 页 |
| `trial.expert3`、`platform.chen` | 专家在个人资料申请增加方向“路径规划”、关键词“门禁”。平台在专家库核对后通过，在运营台查看「路径规划」候选。另查「语义分割」，`trial.expert2` 有来自匿名稿的“特征金字塔”命中 |
| `expert.zhou` | 继续评阅「边缘计算」。六项分值依次填 12、12、16、20、8、12，选建议通过，填完三项必填评语。用“论文围绕贝多芬晚期作品展开分析”开头检查，再改为“论文围绕多尺度任务调度模型展开分析”复查 |
| `platform.chen` | 接评分析进入送审地图，切换送评和接评、定位参考点。起止日均设为启动日前 7 天（北京时间），点查询，1 项接评受小样本保护 |

时长和未接通条款见 [R14 联演记录](docs/AGENT_HANDOFF.md#r14)。学校或专家有待办时，切换账号前先保存或退回列表。

交互服务保留各阶段待办。要自动跑到两批归档，可从仓库根目录单独执行下列回归。它使用自己的临时数据，运行前先停止其他验收任务。

```bash
backend/.venv/bin/python -m pytest -q -c backend/pyproject.toml backend/tests/test_acceptance_server.py -k pilot_rehearsal
```

`operations` 在隔离 schema 中通过现有服务建立虚构学校 `pilot-operations`、OPEN 批次、学校管理员、学生、导师和送审资格。该场景的测试专用密码为 `PilotOnly!2026Test`；可用 `admin.system`、`pilot.school`、`pilot.student` 登录真实模式前端，分别查看“租户与权限”、“批次与评审规则 / 成员与送审资格”、“我的论文”。这些账号和密码仅存在于该次临时验收资源，退出即删除；不得用于开发或生产数据。

另开终端启动真实模式前端，不修改 `.env.local`：

```bash
cd frontend
VITE_DEMO_MODE=false \
VITE_API_PROXY_TARGET=http://127.0.0.1:8011 \
node_modules/.bin/vite --host 127.0.0.1 --port 5186 --strictPort
```

用 `Ctrl-C` 正常停止验收服务会删除本次 schema 和存储目录。强制杀进程可能来不及清理：此时只对启动日志打印的单个 `resource_id`，连接宿主机 5433 的 `paper_review_test` 执行 `DROP SCHEMA "<完整 resource_id>" CASCADE`；再核对并对日志打印的完整 `storage_root` 执行 `find "<完整 storage_root>" -depth -delete`。禁止使用 `test_*` 或目录前缀通配清理。

本机若存在 `frontend/.env.local` 且 `VITE_DEMO_MODE=true`，会走旧演示，不代表后端已完成。

`empty`、`accepted`、`published` 使用默认种子密码 `ChangeMe!dev-only`，账号包括 `student.lin`、`school.wang`、`platform.chen`、`expert.zhou`、`supervisor.zhao`、`admin.system`。

## 首次开通与密码恢复

无种子安装先完成迁移，再按[离线账号维护说明](backend/README.md#离线账号维护)分别开通系统管理员和平台运营账号。系统管理员登录「租户与权限」，通过「官方目录」核对并导入院校与学科，再建立学校和首位学校管理员。平台运营人员通过「专家库」建立专家账号。

登录页的「忘记密码？」会按角色提示联系对象。核验身份后，学校审核员在「成员与送审资格」处理本校学生和导师，系统管理员在「租户与权限」处理学校管理员。专家、平台运营和系统管理员只由运维在停服窗口重置。重置会使旧登录失效，不会启用停用的账号或改变已有评阅任务。

## 材料与部署

- 本轮迁移头为 `0044_pdf_match_terms`。先应用 `0043_expert_profile_changes` 及之前的迁移，再升级至当前头。核对 45 张业务表的强制行级权限。
- 学院统计依赖迁移 `0041_student_college`。独立格式检测与历史记录依赖 `0042_format_check_runs` 和新版后端依赖（含 python-docx、lxml）。升级前备份，先迁移再更新应用，核对成员表的学院列权限和保护触发器。原有学生归属保持不变。系统管理员在「租户与权限 → 学院」补录学院，学校在「成员与送审资格」核对学生归属后即可按学院查看「评审统计」。
- 本轮需同步更新前后端及调用脚本。删除草稿须带 `If-Draft-Revision`，学校通过匿名核验须带 `expected_report_id`，平台首次派单或拒绝后再派须带 `expected_thesis_version` 与 `expected_expert_version`。已配置学科的派单和改派还须携带候选返回的 `matching_version`，字段为 `expected_matching_version`。这些值来自打开确认时的记录。发生版本冲突时先刷新并重新核对，禁止自动套用新版本重试旧决定。详见[跨窗口确认与角色交接](docs/CURRENT.md#跨窗口确认与角色交接)。

原始版和匿名版均需为有效、未加密的 PDF。单文件上限默认 50 MiB，按字节配置 `MAX_UPLOAD_BYTES`。图片、空白页或无法可靠提取文本时转人工复核。自动检测通过仍需学校确认。转换产物需要预览、确认应用并重新核验。

### 生成和核对试点候选

从可信工作树根目录运行，需要本地开发工具链和后端依赖。先检查 `git status --short`，确认未提交的源码适合交付。每次使用新的目标目录，预期迁移头取自独立登记的候选记录。

```bash
backend/.venv/bin/python -IB scripts/prepare_release.py out/pilot-rc1 --expected-head 0044_pdf_match_terms
```

脚本收集指定范围内已跟踪和未跟踪的源码、验收用例及运行资源。后端在副本中预检。前端在临时目录执行锁定安装、类型检查和真实构建，使用同源 `/api/v1`，不继承开发站点的环境文件。首次安装可能需要联网。发布前核对 `release.json` 中的基线、未跟踪文件和逐文件摘要，另存命令输出的清单 SHA-256。基线提交号无法单独还原工作树。

传递整个目录，保留原副本。收件后、安装依赖前，从可信工具目录按独立登记的摘要核对收到的副本。缺件、额外文件、内容变化或符号链接都应停止交付。下面的 `RELEASE_SHA256` 取自登记记录。

```bash
backend/.venv/bin/python -IB scripts/prepare_release.py out/pilot-rc1 --verify "$RELEASE_SHA256"
```

### 运行副本

在另一份工作副本安装依赖。保留完整 `backend/`，包括 `pyproject.toml`、应用、迁移、目录资料、脚本和 `pdf-worker/`。单独安装当前 wheel 会缺少资源。按[转换环境说明](backend/pdf-worker/README.md)准备工作镜像。从副本根目录运行离线预检。

```bash
backend/.venv/bin/python -IB backend/scripts/check_release.py --expected-head 0044_pdf_match_terms
```

预检核对 API 入口及模块来源、PDF 构建输入、唯一迁移头、目录清单与源文件、评语词表和离线维护入口，不连接数据库或执行迁移。预检失败时先修复交付内容，避免用开发机上的文件补齐路径。

在获准的目标环境完成离线迁移和授权后，从 `backend/` 启动 `uvicorn app.main:app`。静态站点只发布 `frontend/dist/`，页面路由回退至 `index.html`，`/api/` 单独代理到后端。禁止将源码、测试、清单和私有材料作为静态资源公开。按[放行清单](docs/superpowers/plans/2026-09-28-pilot-deployment-gates.md)独立核对目标环境。

- 生产 `STORAGE_ROOT` 须为私有材料目录的绝对路径。已有环境先核实原路径实际指向的目录、读写权限和历史材料可读性，避免切换到空目录。
- `GET /healthz` 检查进程存活。`GET /readyz` 使用业务连接比对数据库版本与代码唯一迁移头，匹配才返回 200。缺失版本、版本不符、检查异常分别返回 HTTP 503 和 `not_migrated`、`migration_mismatch`、`unavailable`。迁移后由管理方核对 `alembic_version` 的实际授权，业务角色仅有 `SELECT`，认证角色无访问权限，版本写入由迁移身份负责。
- `APP_ENV=production` 下，API 使用 `BUSINESS_DATABASE_URL` 和 `AUTH_DATABASE_URL` 两个不同登录。仅在离线 Alembic 任务中额外提供 `MIGRATION_DATABASE_URL`，三者登录必须不同。迁移脚本仍通过业务与认证 URL 中的用户名授予权限。生产迁移缺少迁移登录时中止，不回退到 `DATABASE_URL`。核验实际权限、ENABLE/FORCE RLS、跨校访问与认证隔离。探针通过只说明数据库版本匹配。
- 使用随机、非默认且至少 32 字节的 `JWT_SECRET` 和非默认、非空的 `SEED_PASSWORD`。生产禁止演示种子。Uvicorn 已移除访问日志查询串，代理及 CDN 需单独验证。
- 离线维护命令已在本机隔离库验证。正式环境的维护权限、核验与交付渠道、部署、数据保留与备份恢复须按[试点放行清单](docs/superpowers/plans/2026-09-28-pilot-deployment-gates.md)逐项验收。在正式放行前仅使用虚构材料。
