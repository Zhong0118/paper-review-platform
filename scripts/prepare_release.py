"""从当前工作树构建本地试点候选，或按另行登记的清单摘要验收副本。"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory


ROOT = Path(__file__).resolve().parents[1]
MANIFEST = 'release.json'

# 仅复制源码与明确的随包资源。尤其不能递归复制 public、data 或开发目录。
INPUTS = set("""
backend/pyproject.toml backend/alembic.ini backend/alembic/script.py.mako
backend/pdf-worker/Dockerfile backend/pdf-worker/Dockerfile.dockerignore backend/pdf-worker/README.md
backend/data/review-checks-v1.json backend/data/official/manifest.json
backend/data/institution-points.csv
backend/data/official/graduate-2022.pdf backend/data/official/disciplines-2022.csv
backend/data/official/institutions-adult-2026.csv backend/data/official/institutions-adult-2026.xls
backend/data/official/institutions-regular-2026.csv backend/data/official/institutions-regular-2026.xls
frontend/package.json frontend/pnpm-lock.yaml frontend/index.html frontend/vite.config.ts
frontend/tsconfig.json frontend/tsconfig.app.json frontend/tsconfig.node.json frontend/vitest.config.js
frontend/env.d.ts frontend/auto-imports.d.ts frontend/components.d.ts
frontend/src/modules/thesis/data/graduate-disciplines-2022.json
frontend/src/modules/dispatch/components/provincePaths.json
frontend/src/modules/dispatch/components/provincePaths.LICENSE.txt
frontend/public/favicon.svg frontend/public/school-program-template.csv
scripts/prepare_release.py scripts/check_frontend.py scripts/tests/test_prepare_release.py
""".split())


def include_source(path: Path) -> bool:
    if path.as_posix() in INPUTS:
        return True
    if any(part.startswith('.') for part in path.parts):
        return False
    if path.is_relative_to('frontend/src'):
        return path.suffix in {'.ts', '.vue', '.css'}
    return (path.suffix == '.py' and path.parts[0] == 'backend'
            and path.parts[1] in {'app', 'alembic', 'scripts', 'tests'})


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT, text=True)


def snapshot(directory: Path) -> list[str]:
    def sources(flag):
        names = git('ls-files', '-z', flag, '--exclude-standard', '--', 'backend', 'frontend', 'scripts')
        return {name for name in names.split('\0') if name and include_source(Path(name))}

    new = sources('--others')
    selected = sources('--cached') | new
    if missing := INPUTS - selected:
        raise ValueError('候选输入缺失 ' + ', '.join(sorted(missing)))
    for name in sorted(selected):
        source = ROOT / name
        if not source.is_file() or source.resolve() != source:
            raise ValueError(f'源码缺失或路径包含符号链接 {name}')
        target = directory / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
    return sorted(new)


def digest(path: Path) -> str:
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def file_hashes(directory: Path) -> dict[str, str]:
    files = {}
    for path in directory.rglob('*'):
        name = path.relative_to(directory).as_posix()
        if path.is_symlink() or not (path.is_file() or path.is_dir()):
            raise ValueError(f'候选包含非常规文件 {name}')
        if path.is_file() and name != MANIFEST:
            files[name] = digest(path)
    return files


def verify(directory: Path, expected: str) -> None:
    record = directory / MANIFEST
    if record.is_symlink() or not record.is_file() or digest(record) != expected:
        raise ValueError('候选清单缺失或与登记的 SHA-256 不符')
    data = json.loads(record.read_text(encoding='utf-8'))
    if not isinstance(data, dict) or not isinstance(data.get('files'), dict) or not data['files']:
        raise ValueError('候选清单缺少文件记录')
    recorded = data['files']
    actual = file_hashes(directory)
    for name in sorted(recorded.keys() | actual.keys()):
        if actual.get(name) != recorded.get(name):
            reason = '缺失' if name not in actual else '额外' if name not in recorded else '内容变化'
            raise ValueError(f'候选文件{reason} {name}')


def build(directory: Path, head: str) -> str:
    from scripts.check_frontend import check_frontend

    base = git('rev-parse', 'HEAD').strip()
    new = snapshot(directory)
    env = {k: os.environ[k] for k in ('PATH', 'HOME', 'TMPDIR', 'LANG', 'PNPM_HOME') if k in os.environ}
    subprocess.run([sys.executable, '-IB', 'backend/scripts/check_release.py', '--expected-head', head],
                   check=True, cwd=directory, env=env)
    # Vite 插件会改写声明文件。只带回构建产物，保留原始源码及锁文件。
    with TemporaryDirectory(prefix='paper-review-build-') as tmp:
        frontend = Path(tmp) / 'frontend'
        shutil.copytree(directory / 'frontend', frontend)
        subprocess.run(['pnpm', 'install', '--frozen-lockfile'], check=True, cwd=frontend, env=env)
        env.update(VITE_DEMO_MODE='false', VITE_API_BASE_URL='/api/v1')
        subprocess.run(['pnpm', 'run', 'build', '--manifest'], check=True, cwd=frontend, env=env)
        check_frontend(frontend)
        # 保留构建依据，静态站点不公开源码模块清单。
        dist = shutil.copytree(frontend / 'dist', directory / 'frontend/dist', symlinks=True)
        (dist / '.vite/manifest.json').rename(dist.parent / 'vite-manifest.json')
        (dist / '.vite').rmdir()

    data = {
        'base_commit': base, 'migration_head': head, 'untracked': new,
        'demo': False, 'api_base': env['VITE_API_BASE_URL'], 'files': file_hashes(directory),
    }
    record = directory / MANIFEST
    record.write_text(json.dumps(data, indent=2, sort_keys=True, ensure_ascii=False) + '\n', encoding='utf-8')
    return digest(record)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path, help='独立候选目录')
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument('--expected-head', help='生成候选，使用登记的唯一迁移头')
    action.add_argument('--verify', help='只读复核，传入另行登记的 release.json SHA-256')
    args = parser.parse_args()
    destination = args.directory.absolute()
    try:
        if args.verify is not None:
            verify(destination, args.verify)
            print('清单摘要及全部候选文件一致')
            return
        if destination.exists() or destination.is_symlink():
            raise ValueError('候选路径已存在，请使用新目录')
        destination.parent.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=destination.parent, prefix='.preparing-') as tmp:
            candidate = Path(tmp) / 'candidate'
            checksum = build(candidate, args.expected_head)
            if destination.exists() or destination.is_symlink():
                raise ValueError('构建期间候选路径已被占用')
            candidate.rename(destination)
        print(f'候选目录 {destination}\n清单 SHA-256 {checksum}')
    except subprocess.CalledProcessError as exc:
        parser.exit(1, f'候选构建失败，请核对上方输出（退出码 {exc.returncode}）\n')
    except (OSError, ValueError) as exc:
        parser.exit(1, f'候选检查失败，{exc}\n')


if __name__ == '__main__':
    sys.path.insert(0, str(ROOT))
    main()
