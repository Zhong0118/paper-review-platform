"""Student material report. Only render stored check results and rule snapshots."""
from datetime import datetime
from io import BytesIO
from xml.sax.saxutils import escape
from zoneinfo import ZoneInfo

from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.platypus import Paragraph, SimpleDocTemplate

FONT = "STSong-Light"
pdfmetrics.registerFont(UnicodeCIDFont(FONT))

CONCLUSIONS = {"PASS": "未发现阻断项", "FAIL": "发现阻断项", "REVIEW_REQUIRED": "需人工核对"}
ORIGINS = {"STUDENT": "学生自查", "SUBMISSION": "提交复检", "SCHOOL": "学校重检"}
TITLE = {
    "FOUND": "前两页找到登记题名",
    "TITLE_NOT_FOUND": "前两页未找到登记题名，请人工核对，不能据此判定内容不一致",
    "NOT_CHECKED": "未能自动核对题名，请人工核对前两页",
}
SOURCES = {"filename": "文件名", "metadata": "文件属性", "thesis_metadata": "论文登记信息", "body": "正文"}
IDENTITIES = {"student_name": "学生姓名", "student_no": "学号", "supervisor_name": "导师姓名"}


def _pages(numbers):
    """Collapse consecutive physical pages without dropping noncontiguous hits."""
    spans = []
    for number in sorted(numbers):
        if spans and spans[-1][1] + 1 == number:
            spans[-1][1] = number
        else:
            spans.append([number, number])
    return "第 " + "、".join(str(a) if a == b else f"{a}–{b}" for a, b in spans) + " 页"


def render_check(summary, metadata, hits):
    output = BytesIO()
    doc = SimpleDocTemplate(output, pagesize=A4, leftMargin=62, rightMargin=62,
                            topMargin=50, bottomMargin=50, title="论文材料检测报告", author="论文盲审平台")
    body = ParagraphStyle("body", fontName=FONT, fontSize=11, leading=18, wordWrap="CJK",
                          textColor=HexColor("#203348"), spaceAfter=4)
    heading = ParagraphStyle("heading", parent=body, fontSize=14, leading=21, textColor=HexColor("#174a79"),
                             spaceBefore=10, keepWithNext=True)
    story = []

    def line(value, style=body):
        # The title and school rules are plain text, never ReportLab markup.
        story.append(Paragraph(escape(" ".join(value.splitlines())), style))

    checked = datetime.fromisoformat(summary["created_at"]).astimezone(ZoneInfo("Asia/Shanghai"))
    line("论文材料检测报告", ParagraphStyle("title", parent=heading, fontSize=19, leading=26))
    line(summary["title"] or "检测时未记录题名")
    line(f"检测时间  {checked:%Y-%m-%d %H:%M:%S}（北京时间）　报告编号  {summary['id'][:8]}")
    line("下载时对应当前材料和规则" if summary["current"] else "历史记录，仅供追溯，请以最新有效检测为准")
    version = summary["terms_version"]
    rules_version = f"第 {version} 版" if version is not None else "未记录"
    page_count = f"{summary['page_count']} 页" if summary["page_count"] else "未记录页数"
    line(f"论文第 {summary['version_no']} 版　匿名稿 {page_count}　学校检测规则 {rules_version}")

    line("匿名检测与题名核对", heading)
    origin = ORIGINS.get(metadata.get("origin"))
    line((origin or "自动检测") + "　" + CONCLUSIONS.get(summary["auto_conclusion"], "未记录"))
    line("题名　" + TITLE.get(summary["title_status"], "此记录未包含题名核对结果"))
    if metadata.get("uncertain"):
        pages = metadata.get("uncertain_pages")
        line(f"{_pages(pages) if pages else '部分材料'}可能无法完整提取文字，请人工核对")

    line("敏感词与身份线索", heading)
    if hits:
        line("页码按匿名 PDF 的物理页计算。身份线索仅列类别。")
        for hit in hits:
            position = _pages(hit["pages"]) if hit["pages"] else SOURCES.get(hit["source"], "未记录位置")
            label = hit["term"] or IDENTITIES.get(hit["field"], "其他线索")
            level = {"BLOCK": "阻断", "WARN": "待核查"}.get(hit["severity"], "核对")
            line(f"{level}　{label}　{position}")
    else:
        line("本次未记录敏感词或身份命中")

    line("材料格式", heading)
    check = metadata.get("format_check")
    if not check:
        line("该次检测未包含格式检查")
    elif summary["format_issue_count"] is None:
        line("学校在检测时未设置格式要求")
    else:
        rules = check["rules"]
        requirements = []
        if rules.get("min_pages"):
            requirements.append(f"至少 {rules['min_pages']} 页")
        if rules.get("max_pages"):
            requirements.append(f"至多 {rules['max_pages']} 页")
        if rules.get("require_a4"):
            requirements.append("纸张 A4")
        if rules.get("required_texts"):
            requirements.append("必含文字 " + "、".join(rules["required_texts"]))
        line("检测要求　" + "，".join(requirements))
        for issue in check["issues"]:
            position = "　" + _pages(issue["pages"]) if issue.get("pages") else ""
            line(("待人工核对　" if issue["uncertain"] else "格式提示　") + issue["message"] + position)
        if not check["issues"]:
            line("未发现格式问题")
    line("格式提示供修改参考，送审资格以学校核验为准。")
    doc.build(story)
    return output.getvalue()
