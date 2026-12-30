"""Synthetic school rehearsal, called only inside the isolated acceptance server."""
from uuid import uuid4

from httpx import AsyncClient

from tests.helpers import assignment_payload, attach_files, auth, create_draft, login, submit_current_draft
from tests.pdf_samples import pdf_bytes
from tests.test_review import VALID_DRAFT


# Each row ends at an observable handoff. Keep spring and autumn comparable.
PAPERS = [
    ("图神经网络", "objection"), ("空间索引", "resubmitted"), ("时序推断", "publish"),
    ("边缘计算", "review"), ("增量学习", "reinvited"), ("路径规划", "assign"),
    ("城市交通", "dispatch"), ("机器翻译", "inspect"), ("推荐系统", "returned"), ("图像检索", "draft"),
    ("语音识别", "correction"), ("协同过滤", "publish"), ("信息抽取", "review"),
    ("视觉定位", "invited"), ("语义分割", "assign"), ("强化学习", "dispatch"),
    ("数据压缩", "inspect"), ("车流预测", "inspect"), ("分布式存储", "inspect"), ("智能调度", "draft"),
]


async def submit_pilot_review(request, reviewer, task_id, payload):
    """The pilot intentionally reuses sample comments across several papers."""
    report = await request(reviewer, f"expert-tasks/{task_id}/review-checks", {"payload": payload})
    codes = {finding["code"] for finding in report["findings"]}
    if codes - {"OWN_HISTORY_SIMILARITY"}:
        raise AssertionError(f"Unexpected review warnings: {sorted(codes)}")
    ack = {"payload_hash": report["payload_hash"], "rule_version": report["rule_version"], "codes": sorted(codes)}
    await request(reviewer, f"expert/tasks/{task_id}:submit-final", {**payload, "check_ack": ack})


async def prepare_pilot(client: AsyncClient, password: str, *, tender: bool = False) -> dict[str, str]:
    async def request(actor, path, body=None):
        response = await client.request(
            "GET" if body is None else "POST", "/api/v1/" + path,
            headers=auth(actor, str(uuid4())), json=body,
        )
        response.raise_for_status()
        return response.json()["data"]

    admin = await login(client, "admin.system", password)
    school = await login(client, "school.wang", password)
    platform = await login(client, "platform.chen", password)
    tenants = await request(admin, "system/tenants")
    tenant_id = next(t["id"] for t in tenants if t["code"] == "demo-univ")
    await request(admin, f"system/tenants/{tenant_id}/reviewers", {
        "username": "trial.school", "display_name": "陈老师", "external_id": "TEST-STAFF", "password": password,
    })
    base = "school-admin/batches"
    spring = next(b for b in await request(school, base) if b["code"] == "2026-spring")
    autumn = await request(school, base, {"code": "pilot-autumn", "name": "2026 秋季学位论文评审"})
    await request(school, f"{base}/{autumn['id']}:open", {"expected_version": autumn["version"]})
    members = await request(school, "school-admin/members")
    supervisor = next(m for m in members if m["username"] == "supervisor.zhao")
    # The first student and two experts already exist. Student 21 has no paper.
    for number, surname in enumerate("许韩孙叶江周陆林钱方赵吴张李郑陈夏刘明顾", 2):
        batch = spring if number <= 10 else autumn
        member = await request(school, "school-admin/members", {
            "membership_type": "STUDENT", "username": f"trial.s{number:02}",
            "display_name": surname + ["知夏", "一宁", "乐遥", "星河", "思远"][(number - 2) % 5],
            "external_id": f"TEST2026{number:02}", "password": password,
        })
        await request(school, f"{base}/{batch['id']}/eligibilities", {
            "student_membership_id": member["membership_id"],
            "supervisor_membership_id": supervisor["membership_id"], "degree_type": "硕士",
        })

    await request(school, "school-admin/members", {
        "membership_type": "STUDENT", "username": "trial.notyet",
        "display_name": "贺青", "external_id": "TEST202622", "password": password,
    })
    for number, surname in enumerate("杜余汪姚何潘冯施", 1):
        username = f"trial.expert{number}"
        expert = await request(platform, "platform-review/experts", {
            "username": username, "display_name": surname + "教授", "initial_password": password,
            "unit": "试点研究院", "title": "教授", "discipline_codes": ["0812"],
        })
        await request(platform, f"platform-review/experts/{expert['id']}:review-qualification", {
            "version": expert["version"], "status": "APPROVED", "reason": "虚构试点资格核验",
        })

    ids = {"spring_batch_id": spring["id"], "autumn_batch_id": autumn["id"]}
    if tender:
        from scripts.tender_scenario import configure, sample_pdf
        catalog = await request(admin, "system/catalog-import:preview", {})
        await request(admin, "system/catalog-import:apply", {"fingerprint": catalog["fingerprint"]})
        await configure(client, school, platform, await request(platform, "platform-review/experts"))

    for number, (topic, stop) in enumerate(PAPERS, 1):
        username = "student.lin" if number == 1 else f"trial.s{number:02}"
        student = await login(client, username, password)
        title = topic + "中的多尺度建模与实验分析"
        paper = await create_draft(client, student, title=title)
        if stop == "draft":
            continue
        tid = paper["id"]
        if tender and number in (4, 15, 19):
            ids[{4: 'older_id', 15: 'matching_id', 19: 'warning_id'}[number]] = tid
        path = f"school-review/theses/{tid}"
        for revision in range(2):
            content = title + (" 补充实验章节" if revision else "")
            anonymous = sample_pdf(number, title) if tender and number in (4, 15, 19) else pdf_bytes(content)
            await attach_files(client, student, tid, original_bytes=pdf_bytes(content + " 原稿"),
                               anonymous_bytes=anonymous)
            response = await submit_current_draft(client, f"/api/v1/theses/{tid}:submit",
                headers=auth(student, str(uuid4())), json={"version": paper["version"]})
            response.raise_for_status()
            paper = response.json()["data"]
            if revision or stop not in ("returned", "resubmitted"):
                break
            paper = await request(school, path + ":confirm-anonymization", {
                "version": paper["version"], "decision": "REJECT", "reason": "请补充匿名稿的实验章节",
            })
            if stop == "returned":
                break
        if stop in ("returned", "resubmitted", "inspect"):
            continue
        paper = await request(school, path)
        paper = await request(school, path + ":confirm-anonymization", {
            "version": paper["version"], "decision": "PASS",
            "expected_report_id": paper["anonymization"]["report_id"],
        })
        if stop == "dispatch":
            continue
        await request(school, path + ":confirm-dispatch", {"version": paper["version"]})
        if stop == "assign":
            continue
        assign = f"platform-review/theses/{tid}:assign"
        if stop == "reinvited":
            first = await assignment_payload(client, platform, tid, "expert.zhou")
            invitation = await request(platform, assign, first)
            zhou = await login(client, "expert.zhou", password)
            await request(zhou, f"expert/tasks/{invitation['task']['id']}:reject", {"reason": "时间冲突"})
        # Leave invitations and work in progress on distinct accounts for the rehearsal.
        username = {
            5: "trial.expert1", 11: "trial.expert4", 12: "trial.expert5",
            13: "trial.expert6", 14: "trial.expert7",
        }.get(number, "expert.zhou")
        candidate = await assignment_payload(client, platform, tid, username)
        task = (await request(platform, assign, candidate))["task"]["id"]
        if stop in ("reinvited", "invited"):
            continue
        reviewer = await login(client, username, password)
        await request(reviewer, f"expert/tasks/{task}:accept", {})
        if stop == "review":
            continue
        await submit_pilot_review(request, reviewer, task, VALID_DRAFT)
        if stop == "publish":
            continue
        ready = await request(school, path)
        await request(school, path + ":publish", {"version": ready["version"]})
        if stop == "objection":
            await request(student, f"my/theses/{tid}/objections", {
                "reason": "实验对照部分的评价有待核实", "request": "请复核附录中的对照组数据",
            })
        elif stop == "correction":
            url = f"expert-tasks/{task}/corrections"
            result = await request(reviewer, url)
            item = await request(reviewer, url, {
                "base_result_id": result["base_result_id"], "base_revision_id": None, "reason": "核对评分分项",
            })
            rid = item["id"]
            approved = await request(platform, f"platform-review/corrections/{rid}:decide", {
                "version": item["version"], "decision": "APPROVE", "reason": "同意核对",
            })
            await request(reviewer, f"expert-corrections/{rid}:submit", {
                "version": approved["version"], "payload": {**VALID_DRAFT, "topicValue": 14,
                                                        "revisionAdvice": "补充对照组样本规模与筛选条件"},
            })
    return ids
