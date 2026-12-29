from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from scripts.prepare_release import file_hashes, include_source, verify


class CandidateTests(unittest.TestCase):
    def test_source_scope(self):
        for name in ('backend/alembic/versions/new.py', 'frontend/src/new.vue',
                     'backend/data/institution-points.csv',
                     'frontend/src/modules/dispatch/components/provincePaths.json',
                     'frontend/src/modules/dispatch/components/provincePaths.LICENSE.txt',
                     'backend/pdf-worker/Dockerfile', 'backend/scripts/admin_maintenance.py'):
            self.assertTrue(include_source(Path(name)), name)
        for name in ('frontend/.env.local', 'backend/.env', 'storage/original/a.pdf',
                     'backend/data/official/student.pdf', 'frontend/public/roster.csv',
                     'frontend/dist/old.js', 'frontend/src/debug.key', 'backend/.venv/test.py'):
            self.assertFalse(include_source(Path(name)), name)

    def test_verify_only_accepts_the_recorded_candidate(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            entry = root / 'index.html'
            entry.write_text('initial')
            record = root / 'release.json'
            record.write_text(json.dumps({'files': file_hashes(root)}))
            digest = sha256(record.read_bytes()).hexdigest()
            verify(root, digest)
            entry.unlink()
            with self.assertRaises(ValueError):
                verify(root, digest)
            entry.write_text('changed')
            with self.assertRaises(ValueError):
                verify(root, digest)
            entry.write_text('initial')
            extra = root / '.env'
            extra.write_text('local')
            with self.assertRaises(ValueError):
                verify(root, digest)
            extra.unlink()
            extra.symlink_to(entry)
            with self.assertRaises(ValueError):
                verify(root, digest)
            extra.unlink()
            record.write_text('{}')
            with self.assertRaises(ValueError):
                verify(root, digest)
