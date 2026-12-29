"""离线核对本脚本所在的后端源码交付目录，无需数据库连接。"""
import argparse
from importlib.util import find_spec
import json
import os
from pathlib import Path
import runpy
import sys
import tomllib

BACKEND = Path(__file__).resolve().parents[1]


def check_api():
    from fastapi import FastAPI
    from app.main import app

    if not isinstance(app, FastAPI):
        raise ValueError('missing API entrypoint')
    # 即使开启 Python 隔离模式，editable 安装仍可能从开发目录补入缺失的子模块。
    for name, module in tuple(sys.modules.items()):
        if name.startswith('app.') and (path := getattr(module, '__file__', None)):
            if not Path(path).resolve().is_relative_to(BACKEND / 'app'):
                raise ValueError('app module outside candidate')


def check_pdf_worker():
    worker = 'app/modules/files/transform_worker.py'
    if worker not in Path('pdf-worker/Dockerfile').read_text(encoding='utf-8'):
        raise ValueError('missing PDF worker build input')
    # run_path 使用非 __main__ 的模块名，只加载入口，既不构建镜像也不处理材料。
    for script in ('scripts/build_pdf_worker.py', worker):
        if not callable(runpy.run_path(script).get('main')):
            raise ValueError('missing PDF worker entrypoint')


def check_migrations(expected_head):
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    scripts = ScriptDirectory.from_config(Config('alembic.ini'))
    if Path(scripts.dir).resolve() != BACKEND / 'alembic' or Path(scripts.versions).resolve() != BACKEND / 'alembic/versions':
        raise ValueError('wrong migration directory')
    if scripts.get_heads() != [expected_head]:
        raise ValueError('migration head mismatch')
    # 执行 env.py 会启动数据库迁移，此处只检查环境脚本能编译。
    env = Path('alembic/env.py').read_bytes()
    if not env.strip():
        raise ValueError('empty migration environment')
    compile(env, 'alembic/env.py', 'exec')


def check_catalogs():
    from app.modules.statistics.geography import reference_points
    from app.modules.tenant.catalog_data import SOURCE_DIR, convert_disciplines, convert_institutions, official_bundle

    manifest = json.loads((SOURCE_DIR / 'manifest.json').read_text(encoding='utf-8'))
    required = {'graduate-2022.pdf', 'disciplines-2022.csv'}
    schools = ('regular', 'adult')
    required.update(f'institutions-{name}-2026.{ext}' for name in schools for ext in ('xls', 'csv'))
    files = [item['file'] for item in manifest['files']]
    if sorted(files) != sorted(required) or len(manifest['sources']) != 3:
        raise ValueError('incomplete manifest')
    bundle = official_bundle()  # 校验清单中每个文件的 SHA-256，并读取应用实际导入的内容。
    if convert_disciplines(SOURCE_DIR / 'graduate-2022.pdf') != bundle['disciplines']:
        raise ValueError('discipline snapshot mismatch')
    for name in schools:
        kind = name.upper()
        rows = convert_institutions(SOURCE_DIR / f'institutions-{name}-2026.xls', kind)
        if rows != [row for row in bundle['institutions'] if row['kind'] == kind]:
            raise ValueError('institution snapshot mismatch')
    schools = {(s['code'], s['name'], s['province']) for s in bundle['institutions']}
    points = reference_points()
    if not points or not points.keys() <= schools or len(points) != len({tuple(p.values()) for p in points.values()}):
        raise ValueError('institution reference point mismatch')
    return len(bundle['disciplines']), len(bundle['institutions'])


def check_review_rules():
    from app.modules.review.comment_checks import load_dictionary
    from app.modules.review.comment_similarity import compare_comments

    dictionary = load_dictionary()
    compare_comments('', [], config=dictionary['similarity'])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--expected-head', required=True, help='从候选版本记录读取的预期唯一迁移头')
    args, extra = parser.parse_known_args()
    if extra:
        parser.error('只接受 --expected-head，无需提供连接参数')
    stage = '本地 app 源码'
    try:
        spec = find_spec('app')
        if not spec or not spec.origin or Path(spec.origin).resolve() != BACKEND / 'app/__init__.py':
            raise ValueError('wrong app package')
        stage = '后端依赖声明 pyproject.toml'
        with open('pyproject.toml', 'rb') as metadata:
            if not tomllib.load(metadata)['project']['dependencies']:
                raise ValueError('missing project dependencies')
        stage = 'PDF 转换进程与镜像构建入口'
        check_pdf_worker()
        stage = '迁移环境与预期唯一迁移头'
        check_migrations(args.expected_head)
        stage = '候选目录内的 API 启动入口与依赖'
        check_api()
        stage = '官方目录清单、摘要或源文件内容'
        disciplines, institutions = check_catalogs()
        stage = '评语检查词表与相似性配置'
        check_review_rules()
        stage = '离线账号维护入口'
        if not callable(runpy.run_path('scripts/admin_maintenance.py').get('main')):
            raise ValueError('missing maintenance entrypoint')
    except Exception:
        # 配置解析和依赖导入异常可能包含连接参数或文件正文。
        print(f'交付预检失败，请核对{stage}', file=sys.stderr)
        return 1
    print(f'交付预检通过，迁移头 {args.expected_head}，{disciplines} 个学科，{institutions} 所院校')
    return 0


if __name__ == '__main__':
    os.chdir(BACKEND)
    sys.path.insert(0, str(BACKEND))
    sys.dont_write_bytecode = True
    sys.exit(main())
