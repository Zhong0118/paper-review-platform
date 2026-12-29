"""Check an isolated copy, including when the development app is still importable."""
import os
from pathlib import Path
import shutil
import subprocess
import sys

from alembic.script import ScriptDirectory


def test_release_preflight_uses_candidate_files_and_expected_revision(tmp_path):
    source = Path(__file__).resolve().parents[1]
    head = ScriptDirectory(str(source / 'alembic')).get_current_head()
    for name in ('alembic', 'app', 'data', 'pdf-worker'):
        shutil.copytree(source / name, tmp_path / name, ignore=shutil.ignore_patterns('__pycache__'))
    (tmp_path / 'scripts').mkdir()
    for script in ('check_release.py', 'admin_maintenance.py', 'build_pdf_worker.py'):
        shutil.copy(source / 'scripts' / script, tmp_path / 'scripts')
    shutil.copy(source / 'alembic.ini', tmp_path)
    shutil.copy(source / 'pyproject.toml', tmp_path)

    def run(expected):
        return subprocess.run(
            [sys.executable, '-B', str(tmp_path / 'scripts/check_release.py'), '--expected-head', expected],
            cwd=source, env={'PATH': os.environ['PATH'], 'PYTHONPATH': str(source)}, capture_output=True, text=True,
        )

    success = run(head)
    assert success.returncode == 0, success.stderr
    assert run('unexpected_revision').returncode != 0
    for relative, stage in (
        ('app/main.py', 'API'),
        ('app/api.py', 'API'),
        ('pyproject.toml', 'pyproject.toml'),
        ('scripts/build_pdf_worker.py', 'PDF'),
        ('pdf-worker/Dockerfile', 'PDF'),
        ('app/modules/files/transform_worker.py', 'PDF'),
    ):
        candidate = tmp_path / relative
        candidate.unlink()
        missing = run(head)
        assert missing.returncode != 0 and stage in missing.stderr, relative
        shutil.copy(source / relative, candidate)
    (tmp_path / 'data/review-checks-v1.json').write_text('{"version":"private-value","entries":[]}')
    missing = run(head)
    assert missing.returncode != 0 and '评语' in missing.stderr
    assert 'private-value' not in missing.stdout + missing.stderr
    shutil.rmtree(tmp_path / 'app')
    assert run(head).returncode != 0
