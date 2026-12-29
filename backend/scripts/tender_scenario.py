"""Fictional rehearsal inputs for the temporary acceptance server only."""
import csv
from io import BytesIO
from pathlib import Path
import re
from uuid import UUID
from zipfile import ZipFile

from docx import Document
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen.canvas import Canvas
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from app.modules.thesis.format_documents import COLUMNS
from scripts.local_test_db import TEST_DB_NAME, validate_database_target
from tests.helpers import auth
from tests.pdf_samples import pdf_bytes


async def configure(client, school, platform, experts):
    settings = await client.put('/api/v1/school-admin/sensitive-terms', headers=auth(school), json={
        'expected_version': 0,
        'terms': [{'text': '东滨研究中心', 'severity': 'WARN', 'description': '请核对研究机构名'}],
        'format_rules': {'require_a4': True, 'required_texts': ['摘要', '参考文献']},
    })
    settings.raise_for_status()
    for expert in experts:
        username = expert['username']
        if username not in {'expert.zhou', 'trial.expert2', 'trial.expert4', 'trial.expert5'}:
            continue
        data = dict(version=expert['version'], unit='福州大学', province_name='福建省', title='教授',
                    discipline_codes=['0812'], doctoral_supervisor=True, masters_supervisor=True,
                    source_note='隔离演练虚构资料，单位仅作名录定位示例')
        if username == 'trial.expert2':
            data.update(secondary_disciplines=[{'discipline_code': '0812', 'name': '计算机应用技术'}],
                        research_directions=['语义分割'], keywords=['特征金字塔'])
        response = await client.patch('/api/v1/platform-review/experts/' + expert['id'],
                                      headers=auth(platform), json=data)
        response.raise_for_status()


async def set_rehearsal_dates(test_url: str, schema: str, older_id: str):
    # Only historical dates and the demo tenant's catalog binding have no edit API.
    # Never change workflow stages, matching results, anonymity reports or statistics.
    if not re.fullmatch(r'test_[0-9a-f]{32}', schema):
        raise ValueError('expected an isolated test schema')
    engine = create_async_engine(validate_database_target(test_url), connect_args={'server_settings': {'search_path': schema}})
    try:
        async with engine.begin() as conn:
            if (await conn.execute(text('SELECT current_database(), current_schema()'))).one() != (TEST_DB_NAME, schema):
                raise ValueError('unexpected rehearsal database or schema')
            await conn.execute(text("UPDATE tenants SET institution_code='4111010003' WHERE code='demo-univ'"))
            params = {'id': UUID(older_id)}
            await conn.execute(text("UPDATE theses SET created_at=now()-interval '13 months' WHERE id=:id"), params)
            await conn.execute(text("UPDATE review_rounds SET created_at=now()-interval '7 days' WHERE thesis_id=:id"), params)
    finally:
        await engine.dispose()


def pdf_pages(pages: list[list[str]]) -> bytes:
    output = BytesIO()
    pdf = Canvas(output, pagesize=A4, invariant=1)
    for page in pages:
        pdf.setFont('STSong-Light', 13)
        for number, line in enumerate(page):
            pdf.drawString(56, 755 - number * 30, line)
        pdf.showPage()
    pdf.save()
    return output.getvalue()


def sample_pdf(number: int, title: str) -> bytes:
    if number == 19:
        return pdf_pages([['分布式系统与故障恢复', '摘要', '东滨研究中心提供了虚构测试数据。'],
                          ['实验结果', '数据来自东滨研究中心。', '参考文献']])
    if number == 15:
        return pdf_pages([[title, '摘要', '研究多尺度特征的提取方法。', '关键词：特征金字塔；图像分割', '参考文献']])
    return pdf_pages([[title, '摘要', '面向边缘计算场景，比较多尺度任务调度模型的时延、能耗和吞吐量。',
                       '关键词：边缘计算；任务调度', '实验结果显示，负载变化会影响调度策略的稳定性。', '参考文献']])


def write_samples(directory: Path):
    directory.mkdir()
    title = '分布式存储中的多尺度建模与实验分析'
    (directory / '匿名稿.pdf').write_bytes(sample_pdf(19, title))
    (directory / '修订匿名稿.pdf').write_bytes(pdf_pages([[title, '摘要', '实验数据已匿名处理。', '参考文献']]))
    (directory / '三页正文.pdf').write_bytes(pdf_pages([['智能调度中的多尺度建模与实验分析', '摘要'],
                                                         ['实验方法'], ['参考文献']]))
    (directory / '附录.pdf').write_bytes(pdf_bytes('附录　实验对照表'))
    paper = Document()
    paper.add_heading(title, 0)
    paper.add_paragraph('摘要　比较两组分布式存储实验的时延。')
    table = paper.add_table(rows=2, cols=2, style='Table Grid')
    for cell, value in zip(table.rows[0].cells + table.rows[1].cells, ['方案', '时延', '对照组', '25 ms']):
        cell.text = value
    paper.save(directory / '待批注.docx')
    with ZipFile(directory / '论文.zip', 'w') as archive:
        for filename in ('待批注.docx', '修订匿名稿.pdf'):
            archive.write(directory / filename, filename)
    with (directory / '学生信息.csv').open('w', encoding='utf-8-sig', newline='') as sheet:
        writer = csv.writer(sheet)
        writer.writerow(COLUMNS)
        writer.writerow(['TEST202619', title, 'Distributed Storage', '待批注.docx'])
        writer.writerow(['TEST202620', title, 'Distributed Storage', '修订匿名稿.pdf'])
