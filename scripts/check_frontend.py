"""Check the real-mode Vite output before removing build dependencies."""
import json
from pathlib import Path
import re


def check_frontend(frontend: Path) -> None:
    dist = frontend / 'dist'

    def asset(name: str, *, allow_empty: bool = False) -> Path:
        path = dist / name
        if (Path(name).is_absolute() or '..' in Path(name).parts
                or not path.is_file() or (not allow_empty and not path.stat().st_size)):
            raise ValueError(f'前端构建缺少有效资源 {name}')
        return path

    def check_copy(source: Path, name: str) -> None:
        if not source.is_file() or source.read_bytes() != asset(name).read_bytes():
            raise ValueError(f'前端资源与构建来源不一致 {name}')

    try:
        manifest = json.loads(asset('.vite/manifest.json').read_text(encoding='utf-8'))
        entry = manifest['index.html']
        # The real and demo expert libraries are mutually exclusive routes.
        real_page = 'src/modules/expert-management/pages/RealExpertLibraryPage.vue'
        if (real_page not in entry['dynamicImports']
                or any('DemoScenarioController' in key for key in manifest)):
            raise ValueError('请关闭演示模式并重新构建真实前端')
        pdf = frontend / 'node_modules/pdfjs-dist'
        worker = next((v for k, v in manifest.items() if k.endswith('/pdf.worker.min.mjs')), None)
        if not worker:
            raise ValueError('前端构建缺少 PDF 阅读工作线程')
        check_copy(pdf / 'build/pdf.worker.min.mjs', worker['file'])
        for chunk in manifest.values():
            # Vite can tree-shake a shared component chunk down to an empty module.
            shared = not chunk.get('isEntry') and not chunk.get('isDynamicEntry')
            asset(chunk['file'], allow_empty=shared and chunk['file'].endswith('.js'))
            for name in [*chunk.get('css', []), *chunk.get('assets', [])]:
                asset(name)
            for key in [*chunk.get('imports', []), *chunk.get('dynamicImports', [])]:
                if key not in manifest:
                    raise ValueError(f'前端分包引用缺失 {key}')
        html = asset('index.html').read_text(encoding='utf-8')
        refs = set(re.findall(r'(?:src|href)="/([^"]+)"', html))
        if not entry.get('isEntry') or not entry.get('css') or not {entry['file'], *entry['css']} <= refs:
            raise ValueError('前端入口与构建清单不一致')
        for name in refs:
            asset(name)

        for name in ('school-program-template.csv', 'favicon.svg'):
            check_copy(frontend / 'public' / name, name)
        # Vite's manifest excludes files emitted directly by pdf-reader-resources.
        check_copy(pdf / 'LICENSE', 'pdf-reader/LICENSE')
        for folder, pattern in (('cmaps', '*.bcmap'), ('standard_fonts', '*.ttf'),
                                ('wasm', '*.wasm'), ('iccs', '*.icc')):
            if not any((pdf / folder).glob(pattern)):
                raise ValueError(f'PDF 阅读依赖缺失 {folder}')
            for source in (pdf / folder).iterdir():
                check_copy(source, f'pdf-reader/{folder}/{source.name}')
    except (KeyError, TypeError, AttributeError, json.JSONDecodeError, OSError) as error:
        raise ValueError('前端构建清单或资源读取失败') from error
